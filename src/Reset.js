import React from 'react'
import Button from '@mui/material/Button'
import TextField from '@mui/material/TextField'
import CircularProgress from '@mui/material/CircularProgress'
import zxcvbn from 'zxcvbn'
import Session from './Session'
import { getPassDoc, getPassDocNew, commitPassDocSwitch, PASS_DOC_NEW_ID } from './passDoc'

// 帐号密文字段清单（与 AccountForm / ResetRecoveryDialog 保持一致）
const ACCOUNT_FIELDS = ['title', 'username', 'password', 'remark', 'link']

export default class Reset extends React.Component {
  state = {
    score: 0,
    oldPassword: '',
    oldPasswordVerifyFail: false,
    password: '',
    confirmPassword: '',
    confirmPasswordVerifyFail: false,
    doing: false
  }

  scoreWords = ['密码太简单', '密码太简单', '密码强度一般', '密码强度较高', '密码强度极高']

  componentDidMount () {
    // 卸载守卫：改密写库异步段在组件卸载后不再 setState（写库操作本身只在 doReset 内同步发生）
    this.mounted = true
  }

  componentWillUnmount () {
    this.mounted = false
    if (this.resetTimer) {
      clearTimeout(this.resetTimer)
      this.resetTimer = null
    }
  }

  handleOldPasswordChange = (e) => {
    const oldPassword = e.target.value
    this.setState({ oldPassword, oldPasswordVerifyFail: false })
  }

  handlePasswordChange = (e) => {
    const password = e.target.value
    const score = password ? zxcvbn(password).score : 0
    this.setState({ password, score })
  }

  handleConfirmPasswordChange = (e) => {
    const confirmPassword = e.target.value
    this.setState({ confirmPassword, confirmPasswordVerifyFail: false })
  }

  // 「锚点保留」分支的统一出口（方案 4.2.7）：清免密凭证 + 退回 Door；
  // Passwords 在改密页关闭时重判路由，锚点残留会被识别并切入恢复模式
  exitToRecovery = (oldMasterKey, newMasterKey) => {
    Session.clear('password-changed')
    if (oldMasterKey) oldMasterKey.fill(0)
    if (newMasterKey) newMasterKey.fill(0)
    if (this.mounted) this.setState({ doing: false })
    this.props.onOut()
    this.props.showMessage('修改未完成，请重新解锁，将引导完成修改', 'error')
  }

  handleReset = () => {
    const { score, oldPassword, password, confirmPassword } = this.state
    if (!oldPassword || !password || !confirmPassword || score < 2) return
    if (password !== confirmPassword) return this.setState({ confirmPasswordVerifyFail: true })
    // 双保险（方案 4.2.7）：锚点残留说明上次改密未完成，改密页此时本应已被解锁拦截挡住
    if (getPassDocNew()) {
      this.props.showMessage('上次修改未完成，请按恢复引导操作', 'error')
      this.props.onOut()
      return
    }
    const passDoc = getPassDoc()
    if (!passDoc) return
    const oldVerify = window.services.verifyPassword(oldPassword, passDoc)
    if (!oldVerify.ok) {
      if (oldVerify.reason === 'passdoc-corrupt') {
        console.error('[Reset] passdoc 损坏，改密中止')
        this.props.showMessage('开门密码数据损坏', 'error')
      } else {
        this.setState({ oldPasswordVerifyFail: true })
      }
      return
    }
    let newBody
    let newVerify
    try {
      newBody = window.services.hashPassword(password)
      newVerify = window.services.verifyPassword(password, newBody)
    } catch (e) {
      console.error('[Reset] 新哈希生成失败', e)
      if (oldVerify.masterKey) oldVerify.masterKey.fill(0)
      this.props.showMessage('修改失败，请重试', 'error')
      return
    }
    if (!newVerify.ok) {
      // 不可达（body 刚生成）；防御性中断，不做任何写库
      console.error('[Reset] 新哈希自校验失败', newVerify)
      if (oldVerify.masterKey) oldVerify.masterKey.fill(0)
      this.props.showMessage('修改失败，请重试', 'error')
      return
    }
    this.setState({ doing: true })
    // 让 doing 态先渲染再执行全量重加密（既有写法）；卸载时定时器被清除
    this.resetTimer = setTimeout(() => {
      this.doReset(passDoc, oldVerify.masterKey, newVerify.masterKey, newBody)
    }, 50)
  }

  // 两阶段改密（方案 4.2.7）：阶段一全量解密校验零写库；
  // 阶段二三步提交——① 落锚点 passdoc.new、② bulkDocs 重加密、③ 切 passdoc 本体并删锚点
  doReset = (passDoc, oldMasterKey, newMasterKey, newBody) => {
    try {
      // 阶段一：任一字段解密失败即全流程中止，此时零写库、数据无损
      const accounts = window.utools.db.allDocs('account/')
      const staged = []
      for (const item of accounts) {
        const doc = { ...item }
        let changed = false
        for (const field of ACCOUNT_FIELDS) {
          if (!doc[field]) continue
          const plain = window.services.decryptValue(oldMasterKey, doc[field])
          doc[field] = window.services.encryptValue(newMasterKey, plain)
          changed = true
        }
        if (changed) staged.push(doc)
      }
      // ① 落锚点（新文档无 _rev）；已存在说明上次残留未清理，转恢复引导
      const putAnchor = window.utools.db.put({ _id: PASS_DOC_NEW_ID, ...newBody })
      if (putAnchor.error) {
        if (getPassDocNew()) {
          return this.exitToRecovery(oldMasterKey, newMasterKey)
        }
        console.error('[Reset] passdoc.new 写入失败', putAnchor)
        oldMasterKey.fill(0)
        newMasterKey.fill(0)
        if (this.mounted) this.setState({ doing: false })
        this.props.showMessage('写入失败，请重试，数据未变更', 'error')
        return
      }
      // ② 全量重加密写库。判定边界：仅当正常返回且条数与提交数一致时才可区分
      // 「全部失败（零写入）」与「部分成功」；返回结构异常或抛错一律保留锚点走恢复
      let bulkResult = null
      if (staged.length > 0) {
        bulkResult = window.utools.db.bulkDocs(staged)
      }
      if (bulkResult) {
        if (!Array.isArray(bulkResult) || bulkResult.length !== staged.length) {
          console.error('[Reset] bulkDocs 返回结构异常，保留锚点待恢复', bulkResult)
          return this.exitToRecovery(oldMasterKey, newMasterKey)
        }
        const failed = bulkResult.filter(r => r.error)
        if (failed.length === bulkResult.length) {
          // 全部失败（零写入）：删锚点提示重试，passdoc 与密文均未动，数据无损
          console.error('[Reset] bulkDocs 全部失败（零写入），删除锚点', failed)
          const rmResult = window.utools.db.remove({ _id: PASS_DOC_NEW_ID, _rev: putAnchor.rev })
          if (rmResult.error) {
            console.warn('[Reset] 锚点删除失败，残余由恢复模式清理', rmResult)
          }
          oldMasterKey.fill(0)
          newMasterKey.fill(0)
          if (this.mounted) this.setState({ doing: false })
          this.props.showMessage('写入失败，请重试，数据未变更', 'error')
          return
        }
        if (failed.length > 0) {
          // 部分成功：保留锚点（新密文唯一可解的锚），清凭证后退回 Door 进恢复模式
          console.error('[Reset] bulkDocs 部分失败，保留锚点待恢复', failed)
          return this.exitToRecovery(oldMasterKey, newMasterKey)
        }
      }
      // ③ 切换 passdoc 本体并删锚点（统一协议见 passDoc.commitPassDocSwitch）；
      // 另一端已格式化（conflict 重取为 null）时返回 null，保留锚点走恢复而非覆盖他端
      const switched = commitPassDocSwitch(newBody, passDoc._rev)
      if (!switched) {
        console.error('[Reset] passdoc 切换失败，保留锚点待恢复')
        return this.exitToRecovery(oldMasterKey, newMasterKey)
      }
      // 成功收尾
      Session.clear('password-changed')
      oldMasterKey.fill(0)
      newMasterKey.fill(0)
      if (this.mounted) this.setState({ doing: false })
      this.props.onOut()
    } catch (e) {
      // 阶段一解密失败（零写库）或阶段二写库抛异常（锚点可能已落）：按锚点是否残留分流
      console.error('[Reset] 修改开门密码中止', e)
      if (getPassDocNew()) {
        return this.exitToRecovery(oldMasterKey, newMasterKey)
      }
      oldMasterKey.fill(0)
      newMasterKey.fill(0)
      if (this.mounted) this.setState({ doing: false })
      this.props.showMessage('帐号数据无法解密，修改已中止，数据未做任何变更', 'error')
    }
  }

  render () {
    const { doing, oldPassword, oldPasswordVerifyFail, score, password, confirmPassword, confirmPasswordVerifyFail } = this.state
    if (doing) {
      return (
        <div className='reset-doing'>
          <CircularProgress color='secondary' />
          <div className='reset-doing-text'>修改中...</div>
        </div>)
    }
    return (
      <div className='setting-body'>
        <div className='setting-container'>
          <div>
            <TextField
              error={oldPasswordVerifyFail}
              variant='standard'
              autoFocus
              type='password'
              fullWidth
              label='旧的开门密码'
              value={oldPassword}
              onChange={this.handleOldPasswordChange}
              helperText={oldPasswordVerifyFail ? '密码错误' : ''}
            />
          </div>
          <div>
            <TextField
              error={password && score < 2}
              variant='standard'
              type='password'
              fullWidth
              label='新的开门密码'
              value={password}
              onChange={this.handlePasswordChange}
              helperText={password ? this.scoreWords[score] : ''}
            />
          </div>
          <div>
            <TextField
              error={confirmPasswordVerifyFail}
              variant='standard'
              type='password'
              fullWidth
              label='确认开门密码'
              value={confirmPassword}
              onChange={this.handleConfirmPasswordChange}
              helperText={confirmPasswordVerifyFail ? '密码不一致' : ''}
            />
          </div>
          <div>
            <div className='reset-btns'>
              <Button onClick={this.props.onOut} size='small' variant='outlined'>取消</Button>
              <Button
                onClick={this.handleReset}
                disabled={!oldPassword || !password || !confirmPassword || score < 2 || confirmPasswordVerifyFail || oldPasswordVerifyFail}
                color='secondary'
                size='large'
                variant='contained'
              >
                修改密码
              </Button>
            </div>
            <div className='setting-remark'>修改开门密码将所有帐号数据解密再重新加密</div>
          </div>
        </div>
      </div>)
  }
}
