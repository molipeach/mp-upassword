import React from 'react'
import FormGroup from '@mui/material/FormGroup'
import FormControlLabel from '@mui/material/FormControlLabel'
import Checkbox from '@mui/material/Checkbox'
import TextField from '@mui/material/TextField'
import IconButton from '@mui/material/IconButton'
import Slider from '@mui/material/Slider'
import Tooltip from '@mui/material/Tooltip'
import InputAdornment from '@mui/material/InputAdornment'
import TextFormatIcon from '@mui/icons-material/TextFormat'
import GolfCourseIcon from '@mui/icons-material/GolfCourse'
import VpnKeyIcon from '@mui/icons-material/VpnKey'
import ReplayIcon from '@mui/icons-material/Replay'
import RestoreIcon from '@mui/icons-material/Restore'

// 密码学安全随机下标：32 位随机数对字符集长度取模会偏向小下标，
// 落在「不能被整除的余区」的样本重取（拒绝采样），保证每个字符等概率。
// 随机密码禁止使用 Math.random（可预测），环境不支持时抛错由调用方显式失败
const secureRandomIndex = (length) => {
  if (!length) return -1
  if (!window.crypto || typeof window.crypto.getRandomValues !== 'function') {
    throw new Error('当前环境不支持 Web Crypto getRandomValues，拒绝生成非安全随机密码')
  }
  const buffer = new Uint32Array(1)
  const limit = Math.floor(4294967296 / length) * length
  let value = -1
  do {
    window.crypto.getRandomValues(buffer)
    value = buffer[0]
  } while (value >= limit)
  return value % length
}

export default class RandomPassword extends React.Component {
  defaultSpecialCharacters = '!@#$%^&*()_+-=,.<>?/\\|[]{}:;"\'`~'

  constructor (props) {
    super(props)
    // 仅「从未设置过」（getItem 返回 null）时才用默认值：显式清空是用户设置的空字符池，
    // 重进插件后必须保持，不能被默认值覆盖；恢复默认走输入框内的恢复按钮
    const storedSpecialCharacters = window.localStorage.getItem('specialCharacters@' + this.props.from)
    const specialCharacters = storedSpecialCharacters === null ? this.defaultSpecialCharacters : storedSpecialCharacters
    let charTypes = window.localStorage.getItem('charTypes@' + this.props.from)
    if (charTypes) {
      try {
        charTypes = JSON.parse(charTypes)
      } catch (e) {
        console.warn('[RandomPassword] charTypes 解析失败，已按默认值处理', e)
        charTypes = ['0-9', 'a-z', 'A-Z', '*']
      }
    } else {
      charTypes = ['0-9', 'a-z', 'A-Z', '*']
    }
    const lengthValue = parseInt(window.localStorage.getItem('lengthValue@' + this.props.from) || 12, 10) || 12
    this.state = {
      specialCharacters,
      charTypes,
      lengthValue,
      passwordValue: '',
      specialCharsHint: false
    }
  }

  handleKeyDownSpecialCharacters = (e) => {
    // 放行删除、方向键、Tab/Home/End：这些键用于编辑文本与移动焦点，不做字符过滤
    if ([8, 9, 35, 36, 37, 39, 46].includes(e.keyCode)) return
    if (!this.defaultSpecialCharacters.includes(e.key) || this.state.specialCharacters.includes(e.key)) {
      e.preventDefault()
    }
  }

  handleChangeSpecialCharacters = (e) => {
    const value = e.target.value
    // 含非 ASCII 字符（多为粘贴带入）时过滤后接受，不整段拒绝；全部被过滤时保持原值并在输入框下提示
    const filtered = value.split('').filter(c => c.charCodeAt(0) <= 128).join('')
    if (!filtered && value) return
    this.setState({ specialCharacters: filtered, specialCharsHint: filtered !== value })
    window.localStorage.setItem('specialCharacters@' + this.props.from, filtered)
    setTimeout(() => { this.generateRandom() }, 50)
  }

  // 恢复默认特殊字符集：显式入口，与「清空 = 空字符池」语义互斥并存，互不劫持
  handleRestoreDefaultSpecialCharacters = () => {
    this.setState({ specialCharacters: this.defaultSpecialCharacters, specialCharsHint: false })
    window.localStorage.setItem('specialCharacters@' + this.props.from, this.defaultSpecialCharacters)
    setTimeout(() => { this.generateRandom() }, 50)
  }

  handleCharChange = (e) => {
    const key = e.target.value
    if (e.target.checked) {
      if (this.state.charTypes.includes(key)) return
      this.state.charTypes.push(key)
    } else {
      if (this.state.charTypes.length === 1) return
      const index = this.state.charTypes.indexOf(key)
      if (index === -1) return
      this.state.charTypes.splice(index, 1)
    }
    this.setState({ charTypes: this.state.charTypes })
    window.localStorage.setItem('charTypes@' + this.props.from, JSON.stringify(this.state.charTypes))
    setTimeout(() => { this.generateRandom() }, 50)
  }

  handleLengthChange = (event, value) => {
    // 长度框清空时 parseInt('') 得 NaN，必须回退到旧值，否则钳制全部失效、生成空密码
    value = value || parseInt(event.target.value, 10)
    if (!Number.isFinite(value)) value = this.state.lengthValue
    if (value > 256) value = 256
    if (value < 1) value = 1
    this.setState({ lengthValue: value })
    window.localStorage.setItem('lengthValue@' + this.props.from, value)
    if (this.lengthChangeTimeout) {
      clearTimeout(this.lengthChangeTimeout)
    }
    this.lengthChangeTimeout = setTimeout(() => {
      this.lengthChangeTimeout = null
      this.generateRandom()
    }, 50)
  }

  generateRandom = () => {
    const charTypes = this.state.charTypes
    let sourceStr = ''
    sourceStr += charTypes.includes('A-Z') ? 'ABCDEFGHIJKLMNOPQRSTUVWXYZ' : ''
    sourceStr += charTypes.includes('a-z') ? 'abcdefghijklmnopqrstuvwxyz' : ''
    sourceStr += charTypes.includes('0-9') ? '0123456789' : ''
    sourceStr += charTypes.includes('*') ? this.state.specialCharacters : ''
    let passwordValue = ''
    if (sourceStr.length > 0) {
      try {
        for (var i = 0; i < this.state.lengthValue; i++) {
          passwordValue += sourceStr.charAt(secureRandomIndex(sourceStr.length))
        }
      } catch (e) {
        // 安全随机源不可用时宁可不出密码，也不降级到 Math.random；清空旧值避免被误当成新密码
        console.error('[RandomPassword] 安全随机源不可用，未生成密码', e)
        passwordValue = ''
      }
    }
    this.setState({ passwordValue })
  }

  handleReplay = () => {
    this.generateRandom()
  }

  handlePasswordChange = (e) => {
    const value = e.target.value
    if (!value) {
      return this.generateRandom()
    }
    this.setState({ passwordValue: value, lengthValue: value.length })
  }

  getPasswordValue = () => {
    return this.state.passwordValue
  }

  render () {
    const { specialCharacters, charTypes, lengthValue, passwordValue, specialCharsHint } = this.state
    return (
      <div className='random-password'>
        <div>
          <div className='random-password-label'><TextFormatIcon /><span>包含字符</span></div>
          <div>
            <FormGroup row>
              <FormControlLabel
                control={<Checkbox checked={charTypes.includes('0-9')} onChange={this.handleCharChange} value='0-9' color='primary' />}
                label='0-9'
              />
              <FormControlLabel
                control={<Checkbox checked={charTypes.includes('a-z')} onChange={this.handleCharChange} value='a-z' color='primary' />}
                label='a-z'
              />
              <FormControlLabel
                control={<Checkbox checked={charTypes.includes('A-Z')} onChange={this.handleCharChange} value='A-Z' color='primary' />}
                label='A-Z'
              />
              <FormControlLabel
                control={<Checkbox checked={charTypes.includes('*')} onChange={this.handleCharChange} value='*' color='primary' />}
                label={<TextField
                  variant='standard'
                  style={{ width: 240 }}
                  disabled={!charTypes.includes('*')}
                  value={specialCharacters}
                  onKeyDown={this.handleKeyDownSpecialCharacters}
                  onChange={this.handleChangeSpecialCharacters}
                  helperText={specialCharsHint ? '已忽略非 ASCII 字符' : ''}
                  InputProps={{
                    endAdornment: specialCharacters !== this.defaultSpecialCharacters ? (
                      <InputAdornment position='end'>
                        <Tooltip title='恢复默认特殊字符' placement='top'>
                          <IconButton tabIndex={-1} onClick={this.handleRestoreDefaultSpecialCharacters} size='small'>
                            <RestoreIcon />
                          </IconButton>
                        </Tooltip>
                      </InputAdornment>
                    ) : null
                  }}
                />}
              />
            </FormGroup>
          </div>
        </div>
        <div>
          <div className='random-password-label'><GolfCourseIcon /><span>密码长度</span></div>
          <div className='random-password-length-box'>
            <div>
              <Slider min={1} max={256} valueLabelDisplay='auto' value={lengthValue} onChange={this.handleLengthChange} />
            </div>
            <div>
              <TextField variant='outlined' hiddenLabel type='number' size='small' value={lengthValue} onChange={this.handleLengthChange} InputLabelProps={{ shrink: true }} fullWidth />
            </div>
          </div>
        </div>
        <div>
          <div className='random-password-label'><VpnKeyIcon /><span>生成的随机密码</span></div>
          <div>
            <TextField
              fullWidth
              hiddenLabel
              onChange={this.handlePasswordChange}
              value={passwordValue}
              variant='outlined'
              InputProps={{
                endAdornment: (
                  <InputAdornment position='end'>
                    <Tooltip title='重新生成' placement='top'>
                      <IconButton onClick={this.handleReplay} color='primary'>
                        <ReplayIcon />
                      </IconButton>
                    </Tooltip>
                  </InputAdornment>
                )
              }}
            />
          </div>
        </div>
      </div>)
  }
}
