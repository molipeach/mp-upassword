import React from 'react'
import Button from '@mui/material/Button'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogContentText from '@mui/material/DialogContentText'
import DialogTitle from '@mui/material/DialogTitle'
import TextField from '@mui/material/TextField'
import MenuItem from '@mui/material/MenuItem'
import Session, { GRACE_MINUTES_OPTIONS } from './Session'

// 预设免密时长选项由 Session 的白名单派生（0 表示关闭，默认值，行为与未引入免密功能前一致）
const minutesOptions = GRACE_MINUTES_OPTIONS.map(value => ({
  value,
  label: value === 0 ? '关闭' : value + ' 分钟'
}))

export default class GraceSettingDialog extends React.Component {
  state = {
    minutes: 0
  }

  componentDidUpdate (prevProps) {
    // 每次打开时重新读取当前设置回显：设置随 uTools 数据同步，可能已被其他设备修改
    if (!prevProps.open && this.props.open) {
      this.setState({ minutes: Session.getGraceMinutes() })
    }
  }

  handleMinutesChange = (e) => {
    this.setState({ minutes: e.target.value })
  }

  handleSave = () => {
    const { minutes } = this.state
    try {
      Session.saveGraceMinutes(minutes)
    } catch (e) {
      // 保存失败必须中断流程并提示，避免用户误以为设置已生效
      console.warn('[GraceSetting] 保存免密时长失败', e)
      this.props.showMessage('保存失败', 'error')
      return
    }
    // 关闭免密立即作废凭证，下一次进入需重新输密码
    if (!(minutes > 0)) {
      Session.clear('disabled')
    }
    this.props.showMessage('已保存', 'success')
    this.props.onClose()
  }

  handleLockNow = () => {
    this.props.onClose()
    this.props.onLockNow()
  }

  render () {
    const { open, onClose } = this.props
    const { minutes } = this.state
    return (
      <Dialog open={open} onClose={onClose}>
        <DialogTitle>免密设置</DialogTitle>
        <DialogContent className='grace-dialog-content'>
          <TextField
            select
            fullWidth
            variant='standard'
            label='解锁后免密时长'
            value={minutes}
            onChange={this.handleMinutesChange}
          >
            {minutesOptions.map(x => (
              <MenuItem key={x.value} value={x.value}>{x.label}</MenuItem>
            ))}
          </TextField>
          <DialogContentText>
            解锁一次后，在免密时长内再次进入插件无需输入开门密码，以离开插件的时刻重新计时。修改开门密码、手动立即锁定或重启 uTools 后需重新输入。
          </DialogContentText>
          <DialogContentText>
            免密凭证保存在本机内存中，并镜像至本插件的页面会话存储（sessionStorage）；两者均在本机、不写入 uTools 数据库、不随帐号上云，并随插件进程结束或重启 uTools 一并销毁。因此插件进程被结束（例如开启了「退出到后台立即结束运行」）或重启 uTools 后，需重新输入开门密码。
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={this.handleLockNow} size='small' variant='outlined'>立即锁定</Button>
          <Button onClick={this.handleSave} size='small' variant='contained' color='primary'>保存</Button>
        </DialogActions>
      </Dialog>
    )
  }
}
