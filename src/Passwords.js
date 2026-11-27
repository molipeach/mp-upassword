import React from 'react'
import Door from './Door'
import Setting from './Setting'
import Home from './Home'
import Session from './Session'

export default class Passwords extends React.Component {
  constructor (props) {
    super(props)
    // 改密页期间禁止免密自动恢复，避免回焦自动解锁顶掉正在进行的改密流程
    this.resetting = false
    const hadKey = Boolean(window.utools.db.get('bcryptpass'))
    // 构造期惰性校验免密凭证：通过则直接以解锁态挂载（不闪 Door，Door 输入框带 autoFocus，
    // 若挂载后再切换会先闪一帧）；校验失败时 Session 内部已作废凭证并记录原因
    this.state = {
      hadKey,
      keyIV: this.tryRestore() || ''
    }
  }

  componentDidMount () {
    // 窗口重新聚焦时惰性校验免密凭证：失焦自动锁定不作废凭证，免密期内回焦自动解锁；
    // focus 不触发的窗口形态（如分离窗口）降级为手输密码，无安全影响
    window.addEventListener('focus', this.handleWindowFocus)
  }

  componentWillUnmount () {
    window.removeEventListener('focus', this.handleWindowFocus)
    // 以解锁态离开插件（退出插件 / 切到随机密码两条卸载路径）时刷新免密计时锚点
    Session.markLeave()
  }

  // 读取当前开门密码哈希；未设置时返回 undefined（此时凭证必被 restore 作废）
  getPassHash = () => {
    const passDoc = window.utools.db.get('bcryptpass')
    return passDoc ? passDoc.value : undefined
  }

  // 惰性校验唯一调用点：构造期与回焦共用
  tryRestore = () => {
    return Session.restore(Session.getGraceMinutes(), this.getPassHash())
  }

  handleWindowFocus = () => {
    if (this.state.keyIV) return
    if (this.resetting) return
    const keyIV = this.tryRestore()
    if (keyIV) {
      this.setState({ keyIV })
    }
  }

  handleVerify = (passText, errorCallback) => {
    const keyIV = window.services.verifyPassword(passText)
    if (keyIV) {
      // 手动解锁成功：建立免密凭证，与当前开门密码哈希绑定
      Session.start(keyIV, this.getPassHash())
      return this.setState({ keyIV })
    }
    errorCallback()
  }

  handleOut = () => {
    if (this.state.keyIV) {
      // 失焦自动锁定只遮蔽内容，凭证保留（markLocked），免密期内回焦自动解锁
      Session.markLocked()
      this.setState({ keyIV: '' })
      window.utools.removeSubInput()
    }
  }

  handleLockNow = () => {
    // 手动立即锁定：作废免密凭证，回到密码页后必须重新输密码
    Session.clear('manual')
    this.handleOut()
  }

  handleResetStateChange = (resetting) => {
    this.resetting = resetting
  }

  handleSetBcryptPass = (passText) => {
    const isOk = window.services.setBcryptPass(passText)
    if (!isOk) return
    // 插入基本数据
    const newGroup = window.utools.db.put({ _id: 'group/' + Date.now(), name: '默认分组', parentId: '' })
    if (newGroup.ok) {
      const keyiv = window.services.verifyPassword(passText)
      const newAccount = {
        _id: 'account/' + Date.now(),
        title: window.services.encryptValue(keyiv, '默认标题'),
        username: window.services.encryptValue(keyiv, '默认用户名'),
        groupId: newGroup.id,
        createAt: Date.now(),
        sort: 0
      }
      window.utools.db.put(newAccount)
    }
    // 首次设置开门密码不算一次解锁，不建立免密凭证，仍需在 Door 验证一次
    this.setState({ hadKey: true, keyIV: '' })
  }

  render () {
    const { hadKey, keyIV } = this.state
    if (!hadKey) return <Setting onSet={this.handleSetBcryptPass} />
    if (!keyIV) return <Door onVerify={this.handleVerify} onResetStateChange={this.handleResetStateChange} />
    return <Home keyIV={keyIV} onOut={this.handleOut} onLockNow={this.handleLockNow} />
  }
}
