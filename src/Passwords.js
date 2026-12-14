import React from 'react'
import Door from './Door'
import Setting from './Setting'
import Home from './Home'
import Session from './Session'
import SnackbarMessage from './SnackbarMessage'
import ResetRecoveryDialog from './ResetRecoveryDialog'
import { getPassDoc, getPassDocNew, resolveKeyStaleReason, PASS_DOC_ID } from './passDoc'

// 多态启动路由（方案 4.2.4）：判定优先级 恢复 → Setting → Door；
// 免密恢复通过后由 masterKey 状态驱动 Home 渲染。
// 本插件按首个上线版本发布、无存量用户：旧版 bcryptpass 哈希文档不做启动引导，
// 由首次设密顺带清理（方案 D2 修订）
const resolveRoute = () => {
  if (getPassDocNew()) return 'recover'
  if (!getPassDoc()) return 'setting'
  return 'door'
}

export default class Passwords extends React.Component {
  constructor (props) {
    super(props)
    // 改密页期间禁止免密自动恢复，避免回焦自动解锁顶掉正在进行的改密流程
    this.resetting = false
    const route = resolveRoute()
    // verifier 只读一次：构造期恢复与「记录绑定值」必须基于同一份 passdoc，
    // 分两次读之间若有同步写入，会恢复成功却绑定到新的 verifier
    const verifier = this.getVerifier()
    // 凭证绑定值必须在 restore 之前读：restore 校验失败会直接作废凭证，
    // 之后无法区分「从未解锁/已过期」与「凭证因他端改密被作废」，也就无法在进入时说明原因
    const credentialVerifier = Session.getCredentialVerifier()
    // 构造期惰性校验免密凭证（不闪 Door）：仅 door 态执行，恢复态/引导态不做免密恢复；
    // 校验失败时 Session 内部已作废凭证并记录原因
    const masterKey = route === 'door' ? (this.tryRestore(verifier) || null) : null
    // 与 masterKey 成对记录：解锁态下回焦与写库前都以它判定钥匙是否已过期。
    // 三条解锁路径（构造期恢复、手动解锁、回焦恢复）都必须经过这里或 unlockWith，漏一条会每次回焦误锁
    this.masterVerifier = masterKey ? verifier : null
    // 凭证存在但与当前 passdoc 不一致：解锁期间他端改密同步到达（restore 已作废凭证）。
    // 这条覆盖「切走再切回触发了 onPluginOut、组件树已重建」的路径，此时 handleVerifierMismatch 不会执行
    this.pendingMismatchMessage = route === 'door' && !masterKey && Boolean(credentialVerifier) && credentialVerifier !== verifier
    this.state = {
      route,
      masterKey,
      snackbarMessage: { key: 0, type: 'info', body: '' }
    }
  }

  componentDidMount () {
    // 窗口重新聚焦时惰性校验免密凭证：失焦自动锁定不作废凭证，免密期内回焦自动解锁；
    // 仅 door 态生效（方案 4.2.4），其余路由态一律短路，杜绝旧凭证绕过恢复屏进入混合库
    window.addEventListener('focus', this.handleWindowFocus)
    // 挂载后再提示：showMessage 依赖 setState 触发 SnackbarMessage 的 componentDidUpdate，构造期调用不会渲染
    if (this.pendingMismatchMessage) {
      this.pendingMismatchMessage = false
      this.showMessage('开门密码已在其他设备修改，请用新密码解锁', 'warning')
    }
  }

  componentWillUnmount () {
    window.removeEventListener('focus', this.handleWindowFocus)
    // 以解锁态离开插件（退出插件 / 切到随机密码两条卸载路径）时刷新免密计时锚点
    Session.markLeave()
  }

  showMessage = (body, type = 'info') => {
    this.setState({ snackbarMessage: { key: Date.now(), body, type } })
  }

  // 读取当前 passdoc 的 verifier（方案 4.2.3）：免密凭证作废绑定的比对基准
  getVerifier = () => {
    const passDoc = getPassDoc()
    return passDoc ? passDoc.verifier : undefined
  }

  // 惰性校验唯一调用点：构造期与回焦共用。verifier 由调用方传入，
  // 保证「校验用什么」与「unlockWith 记录什么」是同一份
  tryRestore = (verifier) => {
    return Session.restore(Session.getGraceMinutes(), verifier)
  }

  // 解锁态唯一写入口：保证 masterVerifier 与 masterKey 同步更新，三条解锁路径共用
  unlockWith = (masterKey, verifier) => {
    this.masterVerifier = verifier
    this.setState({ masterKey })
  }

  handleWindowFocus = () => {
    if (this.resetting) return
    // 回焦先重判路由（方案 4.2.4）：云同步可能改变 db 态（锚点到达 / passdoc 消失 / 旧数据出现），
    // 路由漂移时旧免密凭证必须先作废再重判，杜绝旧钥进入混合库
    const nextRoute = resolveRoute()
    if (nextRoute !== this.state.route) {
      Session.clear('route-changed')
      this.setState({ route: nextRoute, masterKey: null })
      return
    }
    if (this.state.route !== 'door') return
    const verifier = this.getVerifier()
    // 已解锁态同样核对：解锁期间他端改密同步到达、或改密中断锚点经同步出现，
    // 内存里的 masterKey 都已不可用，继续持有会在写库时用旧钥覆盖新钥密文
    if (this.state.masterKey) {
      const staleReason = resolveKeyStaleReason(this.masterVerifier)
      if (staleReason) this.handleVerifierMismatch(staleReason)
      return
    }
    const masterKey = this.tryRestore(verifier)
    if (masterKey) {
      this.unlockWith(masterKey, verifier)
    }
  }

  handleVerify = (passText, errorCallback) => {
    // 解锁拦截（方案 4.2.5 双保险）：锚点残留说明上次改密未完成，不建凭证直接进恢复模式
    if (getPassDocNew()) {
      this.setState({ route: 'recover' })
      return
    }
    const passDoc = getPassDoc()
    if (!passDoc) {
      // 他端格式化同步到达：路由漂移回 Setting（方案 3.2.1 Door→Setting），不误报数据损坏
      Session.clear('passdoc-missing')
      this.setState({ route: resolveRoute(), masterKey: null })
      return
    }
    const result = window.services.verifyPassword(passText, passDoc)
    if (result.ok) {
      // 手动解锁成功：建立免密凭证，与当前开门密码哈希校验值（verifier）绑定；
      // 绑定值直接取自本次校验的 passdoc，避免二次读库
      Session.start(result.masterKey, passDoc.verifier)
      return this.unlockWith(result.masterKey, passDoc.verifier)
    }
    if (result.reason === 'passdoc-corrupt') {
      this.showMessage('开门密码数据损坏', 'error')
    }
    errorCallback()
  }

  handleOut = () => {
    if (this.state.masterKey) {
      // 失焦自动锁定只遮蔽内容，凭证保留（markLocked），免密期内回焦自动解锁
      Session.markLocked()
      this.setState({ masterKey: null })
      window.utools.removeSubInput()
    }
  }

  // 钥匙失效的统一出口（verifier 不一致 / 锚点残留 / passdoc 消失）：
  // 作废凭证并退回密码页，向用户说明原因
  handleVerifierMismatch = (reason) => {
    Session.clear('hash-mismatch')
    this.masterVerifier = null
    // 提示必须写在 setState 回调里：点「+」新建等合成事件路径下，React 17 会把相邻两次
    // setState 批量合并成一次渲染，合并后 SnackbarMessage 只是首次挂载、componentDidUpdate
    // 不执行，提示不会显示；也不要改成「挂载时也打开」，那会让旧提示在每次重新锁定时重放
    this.setState({ masterKey: null }, () => {
      window.utools.removeSubInput()
      this.showMessage(
        reason === 'anchor'
          ? '检测到上次修改开门密码未完成，本机已锁定，请重新解锁以继续完成修改'
          : '开门密码已在其他设备修改，本机已锁定，请用新密码重新解锁（未保存的修改不会写入）',
        'warning'
      )
    })
  }

  handleLockNow = () => {
    // 手动立即锁定：作废免密凭证，回到密码页后必须重新输密码
    Session.clear('manual')
    this.handleOut()
  }

  handleResetStateChange = (resetting) => {
    this.resetting = resetting
    // 改密页关闭（完成/中止/取消）时重判路由（方案 4.2.4）：
    // 部分失败残留的锚点在此被识别并切入恢复模式，而非滞留 Door 允许旧密码进入混合库
    if (!resetting) {
      this.setState({ route: resolveRoute(), masterKey: null })
    }
  }

  handleSetupPass = (passText) => {
    try {
      const body = window.services.hashPassword(passText)
      const result = window.utools.db.put({ _id: PASS_DOC_ID, ...body })
      if (result.error) {
        console.error('[Passwords] 设密写库失败', result)
        this.showMessage('数据写入错误，请重试', 'error')
        return
      }
      // 顺带清理旧版遗留的 bcryptpass 哈希文档（首个上线版本无存量用户，仅删过时哈希不动旧密文）
      const legacyPassDoc = window.utools.db.get('bcryptpass')
      if (legacyPassDoc) window.utools.db.remove(legacyPassDoc)
      // 自校验取钥（方案 4.2.1）：复用刚生成的哈希一次派生，省一次 scrypt；用完即弃
      const verify = window.services.verifyPassword(passText, body)
      if (!verify.ok) {
        console.error('[Passwords] 新哈希自校验失败', verify)
        this.showMessage('设置失败，请重试', 'error')
        return
      }
      const newGroup = window.utools.db.put({ _id: 'group/' + Date.now(), name: '默认分组', parentId: '' })
      if (newGroup.ok) {
        const newAccount = {
          _id: 'account/' + Date.now(),
          title: window.services.encryptValue(verify.masterKey, '默认标题'),
          username: window.services.encryptValue(verify.masterKey, '默认用户名'),
          groupId: newGroup.id,
          createAt: Date.now(),
          sort: 0
        }
        window.utools.db.put(newAccount)
      }
      verify.masterKey.fill(0)
      // 首次设置开门密码不算一次解锁，不建立免密凭证，仍需在 Door 验证一次
      this.setState({ route: 'door' })
    } catch (e) {
      console.error('[Passwords] 设置开门密码失败', e)
      this.showMessage('设置失败，请重试', 'error')
    }
  }

  handleRecoveryComplete = () => {
    // 恢复完成重判路由：正常落回 Door；期间 db 态被云同步改变时落到正确入口
    this.setState({ route: resolveRoute(), masterKey: null })
    this.showMessage('修改已完成', 'success')
  }

  render () {
    const { route, masterKey, snackbarMessage } = this.state
    let content
    if (route === 'recover') {
      content = <ResetRecoveryDialog onComplete={this.handleRecoveryComplete} showMessage={this.showMessage} />
    } else if (route === 'setting') {
      content = <Setting onSet={this.handleSetupPass} />
    } else if (!masterKey) {
      content = <Door onVerify={this.handleVerify} onResetStateChange={this.handleResetStateChange} showMessage={this.showMessage} />
    } else {
      content = <Home masterKey={masterKey} onOut={this.handleOut} onLockNow={this.handleLockNow} verifier={this.masterVerifier} onVerifierMismatch={this.handleVerifierMismatch} />
    }
    return (
      <React.Fragment>
        {content}
        {/* Home 自带 SnackbarMessage，门禁层实例仅在非 Home 时挂载 */}
        {!masterKey && <SnackbarMessage message={snackbarMessage} />}
      </React.Fragment>
    )
  }
}
