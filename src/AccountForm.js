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

export default class AccountForm extends React.Component {
  isMacOs = window.utools.isMacOs()

  state = {
    titleValue: '',
    usernameValue: '',
    passwordValue: '',
    remarkValue: '',
    linkValue: '',
    passwordEye: false,
    randomPasswordEl: null,
    // 解密失败待重输的字段集合（方案 4.2.8）：置空展示 + 警告，用户重输保存即自愈
    decryptFailedFields: []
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
    const stateValue = {}
    const failedFields = []
    const data = this.props.data
    ;['title', 'username', 'password', 'remark', 'link'].forEach(f => {
      if (data[f]) {
        try {
          stateValue[f + 'Value'] = window.services.decryptValue(this.props.masterKey, data[f])
        } catch (e) {
          // 解密失败置空待重输（方案 4.2.8）：禁止回填密文，防「密文当明文」二次加密
          console.warn('[AccountForm] 字段解密失败', f, e)
          stateValue[f + 'Value'] = ''
          failedFields.push(f)
        }
      }
    })
    this.setState({ ...stateValue, decryptFailedFields: failedFields })
    window.addEventListener('keydown', this.keydownAction, true)
  }

  componentWillUnmount () {
    // 注册与移除必须同为捕获阶段：removeEventListener 缺 capture 时监听器删不掉，
    // 残留监听器持有含明文字段的组件实例，锁定后按 Ctrl+P / Ctrl+U 仍可复制旧密码
    window.removeEventListener('keydown', this.keydownAction, true)
  }

  UNSAFE_componentWillReceiveProps (nextProps) { // eslint-disable-line
    const stateValue = {}
    const failedFields = []
    ;['title', 'username', 'password', 'remark', 'link'].forEach(f => {
      if (nextProps.data[f]) {
        try {
          stateValue[f + 'Value'] = window.services.decryptValue(nextProps.masterKey, nextProps.data[f])
        } catch (e) {
          console.warn('[AccountForm] 字段解密失败', f, e)
          stateValue[f + 'Value'] = ''
          failedFields.push(f)
        }
      } else {
        stateValue[f + 'Value'] = ''
      }
    })
    this.setState({ ...stateValue, decryptFailedFields: failedFields })
  }

  handleInputChang = field => e => {
    const value = e.target.value
    if (field === 'title' || field === 'username') {
      this.props.decryptAccountDic[this.props.data._id][field] = value
      document.getElementById(this.props.data._id + '_' + field).innerText = value
    }
    const stateValue = {}
    stateValue[field + 'Value'] = value
    // 重新输入即清除该字段的解密失败标记（方案 4.2.8 自愈路径）
    if (this.state.decryptFailedFields.includes(field)) {
      stateValue.decryptFailedFields = this.state.decryptFailedFields.filter(x => x !== field)
    }
    this.setState(stateValue)
    if (this.inputDelayTimer) {
      clearTimeout(this.inputDelayTimer)
    }
    const doc = this.props.data
    this.inputDelayTimer = setTimeout(() => {
      this.inputDelayTimer = null
      // 加密失败不写库（方案 4.2.8）：避免半成品状态落库
      try {
        if (value) {
          doc[field] = window.services.encryptValue(this.props.masterKey, value)
        } else {
          delete doc[field]
        }
        this.props.onUpdate(doc)
      } catch (e) {
        console.error('[AccountForm] 加密失败，本次修改未写库', e)
      }
    }, 300)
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
    if (!this.state.linkValue) return
    window.utools.hideMainWindow(false)
    window.utools.shellOpenExternal(this.state.linkValue)
  }

  handleOkRandomPassword = () => {
    const newPasswordValue = this.randomPasswordRef.getPasswordValue()
    this.handleInputChang('password')({ target: { value: newPasswordValue } })
    this.setState({ randomPasswordEl: null })
  }

  render () {
    const { titleValue, usernameValue, passwordValue, linkValue, remarkValue, passwordEye, randomPasswordEl, decryptFailedFields } = this.state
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
