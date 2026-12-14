import React from 'react'
import TextField from '@mui/material/TextField'
import InputAdornment from '@mui/material/InputAdornment'
import IconButton from '@mui/material/IconButton'
import Button from '@mui/material/Button'
import Tooltip from '@mui/material/Tooltip'
import Popover from '@mui/material/Popover'
import Alert from '@mui/material/Alert'
import TitleIcon from '@mui/icons-material/Title'
import AccountBoxIcon from '@mui/icons-material/AccountBox'
import LinkIcon from '@mui/icons-material/Link'
import VisibilityIcon from '@mui/icons-material/Visibility'
import VisibilityOffIcon from '@mui/icons-material/VisibilityOff'
import ContentCopyIcon from '@mui/icons-material/ContentCopy'
import OpenInBrowserIcon from '@mui/icons-material/OpenInBrowser'
import LockIcon from '@mui/icons-material/Lock'
import ShuffleIcon from '@mui/icons-material/Shuffle'
import SendIcon from '@mui/icons-material/Send'
import RandomPassword from './RandomPassword'
import { hasOpenModal } from './shortcutGuard'

// 解密失败字段的中文映射（方案 4.2.8 警告文案用）
const FIELD_LABELS = { title: '标题', username: '用户名', password: '密码', link: '链接', remark: '说明' }

// 帐号密文字段清单（与 Reset / ResetRecoveryDialog 保持一致）
const ACCOUNT_FIELDS = ['title', 'username', 'password', 'remark', 'link']

// 挂载时执行一次的解密：失败字段置空并记名，禁止把密文回填进表单
// （回填后用户一编辑就会把密文当明文二次加密，造成二次损坏）
const decryptAccountFields = (masterKey, account) => {
  const values = {}
  const failedFields = []
  ACCOUNT_FIELDS.forEach(f => {
    if (!account[f]) {
      values[f + 'Value'] = ''
      return
    }
    try {
      values[f + 'Value'] = window.services.decryptValue(masterKey, account[f])
    } catch (e) {
      console.warn('[AccountForm] 字段解密失败', f, e)
      values[f + 'Value'] = ''
      failedFields.push(f)
    }
  })
  return { values, failedFields }
}

// 只放行 http / https：shellOpenExternal 会把字符串交给系统按协议分发，
// 帐号链接属于可被同步或导入污染的数据，自定义协议（file:/javascript:/ms-*: 等）必须拦截；
// 交给系统的是 URL 规范化后的 href，原始输入不出站
const normalizeLink = (raw) => {
  const value = String(raw || '').trim()
  if (!value) return null
  const candidate = /^[a-z][a-z0-9+.-]*:/i.test(value) ? value : 'https://' + value
  if (!URL.canParse(candidate)) return null
  const parsed = new URL(candidate)
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
  return parsed.href
}

export default class AccountForm extends React.Component {
  isMacOs = window.utools.isMacOs()

  constructor (props) {
    super(props)
    // 解密只在构造期做一次：组件以 data._id 为 key 挂载，切换帐号必然重建实例，
    // 同一帐号的父组件重渲染不会触发任何解密或回填（这是「输入被旧值覆盖」问题的根治点）
    const { values, failedFields } = decryptAccountFields(props.masterKey, props.data)
    this.state = {
      ...values,
      passwordEye: false,
      randomPasswordEl: null,
      decryptFailedFields: failedFields,
      linkInvalid: false
    }
    // 防抖写库的待写字段：按字段暂存后合并成一次写库。
    // 全表单共用一个定时器时，后一字段的输入会清掉前一字段尚未执行的写库，造成静默丢数据
    this.pendingFields = null
    this.writeTimer = null
  }

  keydownAction = (e) => {
    // 弹窗打开期间不执行复制，避免把帐号密码写进剪贴板并隐藏窗口
    if (hasOpenModal()) return
    if ((e.code === 'KeyU' || e.code === 'KeyP') && (this.isMacOs ? e.metaKey : e.ctrlKey)) {
      e.preventDefault()
      e.stopPropagation()
      window.utools.hideMainWindow()
      this.handleCopy(e.code === 'KeyU' ? 'usernameValue' : 'passwordValue')()
    }
    // 方向键不再在此拦截：列表监听已按 shortcutGuard 判定输入类目标（只判断、不拦截事件），
    // 原先捕获阶段 stopPropagation 的写法会连随机密码面板里 Slider 的键盘调节一起拦掉
  }

  componentDidMount () {
    window.addEventListener('keydown', this.keydownAction, true)
  }

  componentWillUnmount () {
    // 注册与移除必须同为捕获阶段：removeEventListener 缺 capture 时监听器删不掉，
    // 残留监听器持有含明文字段的组件实例，锁定后按 Ctrl+P / Ctrl+U 仍可复制旧密码
    window.removeEventListener('keydown', this.keydownAction, true)
    // 卸载前补写：切换帐号 / 锁定 / 退出插件时，300ms 内未到点的输入不能丢。
    // 此时 this.props 仍是旧实例的 props（旧帐号），写回的是正确的帐号
    this.flushPendingWrite()
  }

  handleInputChang = field => e => {
    const value = e.target.value
    if (field === 'title' || field === 'username') {
      // 直接改列表 DOM 的 innerText：react-dnd 的 AccountItem 自带 shouldComponentUpdate，
      // data 原地变更不会触发列表重渲染，左侧列表的实时刷新依赖这两行，删除会导致输入时列表不动
      this.props.decryptAccountDic[this.props.data._id][field] = value
      document.getElementById(this.props.data._id + '_' + field).innerText = value
    }
    const stateValue = {}
    stateValue[field + 'Value'] = value
    // 重新输入即清除该字段的解密失败标记（方案 4.2.8 自愈路径）
    if (this.state.decryptFailedFields.includes(field)) {
      stateValue.decryptFailedFields = this.state.decryptFailedFields.filter(x => x !== field)
    }
    // 链接字段重新输入即清除格式错误提示
    if (field === 'link' && this.state.linkInvalid) {
      stateValue.linkInvalid = false
    }
    this.setState(stateValue)
    this.scheduleWrite(field, value)
  }

  // 按字段暂存待写值并重置 300ms 防抖：到点时把全部待写字段合并成一次写库，
  // 后一字段的输入不会清掉前一字段的修改
  scheduleWrite = (field, value) => {
    if (!this.pendingFields) this.pendingFields = {}
    this.pendingFields[field] = value
    if (this.writeTimer) {
      clearTimeout(this.writeTimer)
    }
    this.writeTimer = setTimeout(() => {
      this.writeTimer = null
      this.flushPendingWrite()
    }, 300)
  }

  // 把暂存字段加密写回当前帐号文档；加密失败不写库（方案 4.2.8），避免半成品状态落库
  flushPendingWrite = () => {
    if (this.writeTimer) {
      clearTimeout(this.writeTimer)
      this.writeTimer = null
    }
    const pending = this.pendingFields
    if (!pending) return
    this.pendingFields = null
    const doc = this.props.data
    try {
      for (const field in pending) {
        if (pending[field]) {
          doc[field] = window.services.encryptValue(this.props.masterKey, pending[field])
        } else {
          delete doc[field]
        }
      }
      this.props.onUpdate(doc)
    } catch (e) {
      console.error('[AccountForm] 加密失败，本次修改未写库', e)
    }
  }

  handleCopy = (target) => () => {
    const targetValue = this.state[target]
    window.utools.copyText(targetValue)
  }

  handlePasswordVisible = () => {
    if (this.state.passwordEye) {
      this.setState({ passwordEye: false })
    } else {
      this.setState({ passwordEye: true })
    }
  }

  handleShowRandomPassword = (e) => {
    this.setState({ randomPasswordEl: e.currentTarget })
    setTimeout(() => {
      this.randomPasswordRef.generateRandom()
    })
  }

  handleCloseRandomPassword = () => {
    this.setState({ randomPasswordEl: null })
  }

  handleOpenLink = () => {
    // 空链接是「还没填」的常态，静默不动作；只有格式非法才提示
    if (!String(this.state.linkValue || '').trim()) return
    const href = normalizeLink(this.state.linkValue)
    if (!href) {
      this.setState({ linkInvalid: true })
      return
    }
    // 保持「先隐藏窗口再拉起系统应用」的既有顺序：插件让出前台，浏览器才能正常置顶
    window.utools.hideMainWindow(false)
    // 官方文档标注返回 Promise，本地类型包声明为 void，两种实现都兼容
    Promise.resolve(window.utools.shellOpenExternal(href)).catch(e => {
      console.error('[AccountForm] 打开链接失败', e)
    })
  }

  handleOkRandomPassword = () => {
    const newPasswordValue = this.randomPasswordRef.getPasswordValue()
    this.handleInputChang('password')({ target: { value: newPasswordValue } })
    this.setState({ randomPasswordEl: null })
  }

  render () {
    const { titleValue, usernameValue, passwordValue, linkValue, remarkValue, passwordEye, randomPasswordEl, decryptFailedFields, linkInvalid } = this.state
    return (
      <div className='account-form'>
        {decryptFailedFields.length > 0 && (
          <Alert severity='warning'>
            {'以下字段无法解密（数据可能已损坏）：' + decryptFailedFields.map(f => FIELD_LABELS[f]).join('、') + '。已清空待重新输入，保存后将覆盖原值。'}
          </Alert>
        )}
        <div>
          <TextField
            fullWidth
            label='标题'
            id='accountFormTitle'
            onChange={this.handleInputChang('title')}
            value={titleValue}
            variant='standard'
            InputProps={{
              startAdornment: (
                <InputAdornment position='start'>
                  <TitleIcon className='account-form-prev-icon' />
                </InputAdornment>
              )
            }}
          />
        </div>
        <div>
          <TextField
            fullWidth
            label='用户名'
            onChange={this.handleInputChang('username')}
            value={usernameValue}
            variant='standard'
            InputProps={{
              startAdornment: (
                <InputAdornment position='start'>
                  <AccountBoxIcon className='account-form-prev-icon' />
                </InputAdornment>
              ),
              endAdornment: (
                <InputAdornment position='end'>
                  <Tooltip title={'复制用户名，快捷键 ' + (this.isMacOs ? 'Command' : 'Ctrl') + '+U'} placement='top-end'>
                    <IconButton tabIndex={-1} onClick={this.handleCopy('usernameValue')} size='small'>
                      <ContentCopyIcon />
                    </IconButton>
                  </Tooltip>
                </InputAdornment>
              )
            }}
          />
        </div>
        <div>
          <TextField
            type={passwordEye ? 'text' : 'password'}
            fullWidth
            label='密码'
            onChange={this.handleInputChang('password')}
            value={passwordValue}
            variant='standard'
            InputProps={{
              startAdornment: (
                <InputAdornment position='start'>
                  <LockIcon className='account-form-prev-icon' />
                </InputAdornment>
              ),
              endAdornment: (
                <InputAdornment position='end'>
                  <Tooltip title={passwordEye ? '关闭明文' : '明文显示'} placement='top'>
                    <IconButton tabIndex={-1} onClick={this.handlePasswordVisible} size='small'>
                      {passwordEye ? <VisibilityOffIcon /> : <VisibilityIcon />}
                    </IconButton>
                  </Tooltip>
                  <span className='account-form-icon-divider' />
                  <Tooltip title='生成随机密码' placement='top'>
                    <IconButton tabIndex={-1} onClick={this.handleShowRandomPassword} size='small'>
                      <ShuffleIcon />
                    </IconButton>
                  </Tooltip>
                  <span className='account-form-icon-divider' />
                  <Tooltip title={'复制密码，快捷键 ' + (this.isMacOs ? 'Command' : 'Ctrl') + '+P'} placement='top-end'>
                    <IconButton tabIndex={-1} onClick={this.handleCopy('passwordValue')} size='small'>
                      <ContentCopyIcon />
                    </IconButton>
                  </Tooltip>
                </InputAdornment>
              )
            }}
          />
          <Popover
            open={Boolean(randomPasswordEl)}
            anchorEl={randomPasswordEl}
            onClose={this.handleCloseRandomPassword}
            anchorOrigin={{
              vertical: 'top',
              horizontal: 'right'
            }}
            transformOrigin={{
              vertical: 'top',
              horizontal: 'right'
            }}
          >
            <div className='random-password-popover'>
              <RandomPassword from='accountform' ref={c => { this.randomPasswordRef = c }} />
              <div className='random-password-popover-footer'>
                <Button onClick={this.handleOkRandomPassword} variant='contained' color='primary' endIcon={<SendIcon />}>使用该密码</Button>
              </div>
            </div>
          </Popover>
        </div>
        <div>
          <TextField
            fullWidth
            label='链接'
            onChange={this.handleInputChang('link')}
            value={linkValue}
            variant='standard'
            error={linkInvalid}
            helperText={linkInvalid ? '仅支持打开 http / https 链接（localhost 等需写全协议）' : ''}
            InputProps={{
              startAdornment: (
                <InputAdornment position='start'>
                  <LinkIcon className='account-form-prev-icon' />
                </InputAdornment>
              ),
              endAdornment: (
                <InputAdornment position='end'>
                  <Tooltip title='浏览器中打开' placement='top'>
                    <IconButton tabIndex={-1} onClick={this.handleOpenLink} size='small'>
                      <OpenInBrowserIcon />
                    </IconButton>
                  </Tooltip>
                  <span className='account-form-icon-divider' />
                  <Tooltip title='复制链接' placement='top-end'>
                    <IconButton tabIndex={-1} onClick={this.handleCopy('linkValue')} size='small'>
                      <ContentCopyIcon />
                    </IconButton>
                  </Tooltip>
                </InputAdornment>
              )
            }}
          />
        </div>
        <div>
          <TextField
            fullWidth
            label='说明'
            multiline
            rows={9}
            value={remarkValue}
            onChange={this.handleInputChang('remark')}
            InputLabelProps={{ shrink: true }}
            variant='outlined'
            className='account-form-remark'
          />
        </div>
      </div>
    )
  }
}
