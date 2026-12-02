import React from 'react'
import Button from '@mui/material/Button'
import TextField from '@mui/material/TextField'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogContentText from '@mui/material/DialogContentText'
import DialogTitle from '@mui/material/DialogTitle'
import FormControlLabel from '@mui/material/FormControlLabel'
import Checkbox from '@mui/material/Checkbox'
import DescriptionIcon from '@mui/icons-material/Description'
import { getPassDoc } from './passDoc'

// 解密失败字段的中文映射（中止提示明示字段，方案 4.2.8）
const FIELD_LABELS = { title: '标题', username: '用户名', password: '密码', link: '链接', remark: '说明' }

export default class ExportDialog extends React.Component {
  state = {
    open: false,
    password: '',
    subChecked: false
  }

  componentDidUpdate (prevProps) {
    if (prevProps.data !== this.props.data) {
      this.setState({ open: true, password: '', subChecked: false })
    }
  }

  handleClose = (event) => {
    this.setState({ open: false })
  }

  handlePasswordChange = (e) => {
    this.setState({ password: e.target.value })
  }

  handleSubCheckeckChange = (e) => {
    this.setState({ subChecked: e.target.checked })
  }

  getTreeGroupIds = (node, ids) => {
    ids.push(node._id)
    if (node.childs) {
      for (const n of node.childs) {
        this.getTreeGroupIds(n, ids)
      }
    }
  }

  // 带字段上下文的解密：任一字段失败即中止整次导出（方案 4.2.8，导出是可信备份通道，
  // 部分导出会制造看似完整的坏备份）
  decryptField = (masterKey, value, field) => {
    try {
      return window.services.decryptValue(masterKey, value)
    } catch (e) {
      console.warn('[ExportDialog] 字段解密失败，导出中止', field, e)
      throw new Error('帐号「' + FIELD_LABELS[field] + '」字段无法解密')
    }
  }

  // Windows 文件名非法字符与保留名清洗（方案 4.2.9：分组名由用户自由输入，无字符校验）
  sanitizeGroupName = (name) => {
    let safe = String(name || '').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').replace(/[\s.]+$/, '')
    if (!safe) safe = '未命名分组'
    if (/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\..*)?$/i.test(safe)) safe = 'up_' + safe
    return safe.slice(0, 60)
  }

  // 导出文件名生成（方案 4.2.9 挪到前端）：本地时间戳到秒防同分组连续导出重名
  buildExportFileName = (groupName) => {
    const now = new Date()
    const pad = (n) => String(n).padStart(2, '0')
    const timestamp = '' + now.getFullYear() + pad(now.getMonth() + 1) + pad(now.getDate()) + '-' + pad(now.getHours()) + pad(now.getMinutes()) + pad(now.getSeconds())
    return '无忘密码-' + this.sanitizeGroupName(groupName) + '-' + timestamp + '.txt'
  }

  handleExport = () => {
    const { data, group2Accounts } = this.props
    if (!data) return
    // 导出强制重验密码（不受免密影响）；passdoc 损坏与密码错误分开提示（方案 4.1.1）
    const result = window.services.verifyPassword(this.state.password, getPassDoc())
    if (!result.ok) {
      if (result.reason === 'passdoc-corrupt') {
        console.error('[ExportDialog] passdoc 损坏，导出中止')
        return this.props.showMessage('开门密码数据损坏', 'error')
      }
      return this.props.showMessage('开门密码错误', 'error')
    }
    this.setState({ open: false })
    const masterKey = result.masterKey
    try {
      const accountList = []
      if (this.state.subChecked) {
        const ids = []
        this.getTreeGroupIds(data.group, ids)
        for (const id of ids) {
          const arr = group2Accounts[id]
          if (arr) accountList.push(...arr)
        }
      } else {
        const arr = group2Accounts[data.group._id]
        if (arr) accountList.push(...arr)
      }
      const contentArray = []
      accountList.forEach(x => {
        let content = '【' + this.decryptField(masterKey, x.title, 'title') + '】\n'
        content += '用户名：' + this.decryptField(masterKey, x.username, 'username') + '\n'
        content += '密码：' + this.decryptField(masterKey, x.password, 'password') + '\n'
        if (x.link) {
          content += '链接：' + this.decryptField(masterKey, x.link, 'link') + '\n'
        }
        if (x.remark) {
          content += '说明：' + this.decryptField(masterKey, x.remark, 'remark') + '\n'
        }
        contentArray.push(content)
      })
      const fileName = this.buildExportFileName(data.group.name)
      // 系统保存对话框（方案 4.2.9）：filters 仅引导不强制，preload 白名单兜底；
      // 取消是用户明确意图，静默返回。分隔符硬编码 \\ 可接受（platform 仅 win32）
      const filePath = window.utools.showSaveDialog({
        title: '导出明文帐号数据',
        defaultPath: window.utools.getPath('downloads') + '\\' + fileName,
        buttonLabel: '导出',
        filters: [{ name: '文本文件 (txt)', extensions: ['txt'] }]
      })
      if (!filePath) return
      const savedPath = window.services.writeExportFile(filePath, contentArray.join('\n'))
      window.utools.shellShowItemInFolder(savedPath)
    } catch (e) {
      console.warn('[ExportDialog] 导出中止', e)
      this.props.showMessage(e.message + '，导出已中止', 'error')
    } finally {
      // 本次导出独立派生的密钥用完即擦（与 Session 持有的会话密钥非同一对象）
      masterKey.fill(0)
    }
  }

  render () {
    const { data } = this.props
    if (!data) return false
    const { open, password, subChecked } = this.state
    return (
      <Dialog open={open} onClose={this.handleClose}>
        <DialogTitle>明文帐号数据导出</DialogTitle>
        <DialogContent className='export-dialog-content'>
          <DialogContentText>
            导出「{data.group.name}」帐号数据
          </DialogContentText>
          <TextField
            autoFocus
            value={password}
            onChange={this.handlePasswordChange}
            type='password'
            size='small'
            variant='outlined'
            hiddenLabel
            placeholder='开门密码'
            fullWidth
          />
          <FormControlLabel onChange={this.handleSubCheckeckChange} checked={subChecked} control={<Checkbox />} label='包含子分组帐号数据' />
        </DialogContent>
        <DialogActions>
          <Button disabled={!password} startIcon={<DescriptionIcon />} onClick={this.handleExport} color='primary'>
            导出 TXT
          </Button>
        </DialogActions>
      </Dialog>
    )
  }
}
