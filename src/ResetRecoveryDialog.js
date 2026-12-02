import React from 'react'
import Button from '@mui/material/Button'
import TextField from '@mui/material/TextField'
import CircularProgress from '@mui/material/CircularProgress'
import Alert from '@mui/material/Alert'
import Session from './Session'
import { getPassDoc, getPassDocNew, commitPassDocSwitch, pickPassBody } from './passDoc'

// 帐号密文字段清单（与 AccountForm / Reset 保持一致）
const ACCOUNT_FIELDS = ['title', 'username', 'password', 'remark', 'link']

// 改密中断自愈（方案 4.2.7）：独占渲染、不可关闭、不可跳过——
// 混合态下放行正常入口会让旧钥面对新钥密文，「重输自愈」习惯会把可解数据覆盖成真丢失。
// 全流程编排（试解、重加密、写库）落在组件内，Passwords 只做路由判定与完成回调
export default class ResetRecoveryDialog extends React.Component {
  state = {
    step: 'new',
    newPassword: '',
    oldPassword: '',
    newPasswordError: false,
    oldPasswordError: false,
    anchorCorrupt: false,
    showFormatGuide: false,
    doing: false
  }

  // 卸载守卫与定时器句柄（与 Reset.js 同款）：路由切换/退出插件会卸载本组件
  mounted = false
  timer = null
  // 改密时生成的新钥材料（内存持有，收尾或卸载时擦除）
  newMasterKey = null
  // Step 1 试解出的新钥解不开字段清单（[{ doc, field }]）；finalize 重入时按 _id 重取最新库态
  undecrypted = []

  componentDidMount () {
    this.mounted = true
  }

  componentWillUnmount () {
    this.mounted = false
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    // 异常路径密钥擦除：Step 2 等待期退出插件时 newMasterKey 不得残留内存
    if (this.newMasterKey) this.newMasterKey.fill(0)
    this.newMasterKey = null
  }

  handleNewChange = (e) => {
    this.setState({ newPassword: e.target.value, newPasswordError: false })
  }

  handleOldChange = (e) => {
    this.setState({ oldPassword: e.target.value, oldPasswordError: false })
  }

  // 锚点已消失（另一端完成恢复后同步到达）：数据已收敛，本端直接结束恢复，绝不引导格式化
  exitIfAnchorGone = () => {
    if (getPassDocNew()) return false
    this.completeAndExit(null)
    return true
  }

  // Step 1：验证新钥并对全库试解——全部可解走一段式幂等收尾；否则进 Step 2 追加旧密码
  handleVerifyNew = () => {
    if (this.exitIfAnchorGone()) return
    const result = window.services.verifyPassword(this.state.newPassword, getPassDocNew())
    if (!result.ok) {
      if (result.reason === 'passdoc-corrupt') {
        // 锚点损坏：新钥无法恢复，转格式化重建引导（方案 4.2.7）
        console.error('[Recovery] passdoc.new 损坏，无法恢复')
        this.setState({ anchorCorrupt: true })
      } else {
        this.setState({ newPasswordError: true })
      }
      return
    }
    this.newMasterKey = result.masterKey
    this.setState({ doing: true })
    // 让 doing 态先渲染再跑全库试解（帐号多时有耗时），与改密页 doing 模式一致
    this.timer = setTimeout(() => {
      if (!this.mounted) return
      this.undecrypted = []
      const accounts = window.utools.db.allDocs('account/')
      for (const doc of accounts) {
        for (const field of ACCOUNT_FIELDS) {
          if (!doc[field]) continue
          try {
            window.services.decryptValue(this.newMasterKey, doc[field])
          } catch (e) {
            this.undecrypted.push({ doc, field })
          }
        }
      }
      if (this.undecrypted.length === 0) {
        this.finalize(null)
      } else {
        this.setState({ doing: false, step: 'old' })
      }
    }, 50)
  }

  // Step 2：旧密码验证 + 混合态收尾（方案 4.2.7）；
  // 验证失败先比对 verifier：一致说明 passdoc 已被另一端切换同步到达，转「仅新钥收尾」
  handleVerifyOld = () => {
    if (this.exitIfAnchorGone()) return
    const passDoc = getPassDoc()
    const result = window.services.verifyPassword(this.state.oldPassword, passDoc)
    if (!result.ok) {
      if (result.reason === 'passdoc-corrupt') {
        console.error('[Recovery] passdoc 损坏，无法验证旧密码')
        this.setState({ anchorCorrupt: true })
        return
      }
      const passDocNew = getPassDocNew()
      if (passDoc && passDocNew && passDoc.verifier === passDocNew.verifier) {
        this.finalize(null)
        return
      }
      this.setState({ oldPasswordError: true })
      return
    }
    this.finalize(result.masterKey)
  }

  // 成功收尾：擦除密钥 + 清凭证 + 回调门禁层（重判路由，正常落回 Door）
  completeAndExit = (oldMasterKey) => {
    if (this.newMasterKey) this.newMasterKey.fill(0)
    if (oldMasterKey) oldMasterKey.fill(0)
    this.newMasterKey = null
    this.undecrypted = []
    Session.clear('password-changed')
    this.props.onComplete()
  }

  // 收尾（方案 4.2.7 字段写回三规则 + 统一切换协议）；失败保留锚点可重入
  finalize = (oldMasterKey) => {
    this.setState({ doing: true })
    this.timer = setTimeout(() => {
      try {
        if (!this.mounted) return
        // 重取最新库态重判（Step 1 快照可能已过期）：已被新钥改写的字段跳过，天然幂等可重入；
        // 双钥解不开的字段原密文一字节不动写回（红线：禁止占位/置空落库）
        const docs = []
        if (oldMasterKey) {
          const docMap = new Map()
          for (const { doc, field } of this.undecrypted) {
            const latest = window.utools.db.get(doc._id)
            if (!latest) {
              console.warn('[Recovery] 文档已被另一端删除，跳过', doc._id)
              continue
            }
            try {
              window.services.decryptValue(this.newMasterKey, latest[field])
              continue
            } catch (e) {
              // 新钥解不开，进入旧钥解密分支
            }
            let plain
            try {
              plain = window.services.decryptValue(oldMasterKey, latest[field])
            } catch (e) {
              console.warn('[Recovery] 字段双钥均无法解密，保留原密文', doc._id, field, e)
              continue
            }
            const target = docMap.get(doc._id) || { ...latest }
            target[field] = window.services.encryptValue(this.newMasterKey, plain)
            docMap.set(doc._id, target)
          }
          docs.push(...docMap.values())
        }
        if (docs.length > 0) {
          const results = window.utools.db.bulkDocs(docs)
          if (!Array.isArray(results) || results.length !== docs.length) {
            throw new Error('bulkDocs 返回结构异常')
          }
          const conflictDocs = []
          results.forEach((r, i) => {
            if (!r.error) return
            if (r.name !== 'conflict') {
              throw new Error('bulkDocs 写入失败：' + (r.message || '未知错误'))
            }
            // conflict 项按最新 _rev 重加密重试一次（方案 4.2.7 通用规则）
            const latest = window.utools.db.get(docs[i]._id)
            if (latest) {
              conflictDocs.push({ ...docs[i], _rev: latest._rev })
            } else {
              console.warn('[Recovery] conflict 项已被另一端删除，跳过', docs[i]._id)
            }
          })
          if (conflictDocs.length > 0) {
            const retryResults = window.utools.db.bulkDocs(conflictDocs)
            if (!Array.isArray(retryResults) || retryResults.some(r => r.error)) {
              throw new Error('bulkDocs conflict 重试失败')
            }
          }
        }
        const passDocNew = getPassDocNew()
        if (!passDocNew) throw new Error('锚点已不存在')
        const passDoc = getPassDoc()
        const switched = commitPassDocSwitch(pickPassBody(passDocNew), passDoc ? passDoc._rev : null)
        if (!switched) throw new Error('passdoc 切换失败')
        this.completeAndExit(oldMasterKey)
      } catch (e) {
        console.error('[Recovery] 恢复收尾失败，锚点保留可重试', e)
        if (oldMasterKey) oldMasterKey.fill(0)
        if (!this.mounted) return
        this.setState({ doing: false })
        this.props.showMessage('恢复失败，请重试', 'error')
      }
    }, 50)
  }

  render () {
    const { step, newPassword, oldPassword, newPasswordError, oldPasswordError, anchorCorrupt, showFormatGuide, doing } = this.state
    // doing 态整屏独占（方案 4.2.7）：复用改密页的整屏样式，避免与表单并存
    if (doing) {
      return (
        <div className='reset-doing'>
          <CircularProgress color='secondary' />
          <div className='reset-doing-text'>处理中...</div>
        </div>
      )
    }
    return (
      <div className='setting-body'>
        <h2>检测到上次修改开门密码未完成</h2>
        <div className='setting-container setting-container-flow'>
          {step === 'new' && !anchorCorrupt && (
            <div>
              <div className='setting-remark'>请输入当时要设置的新开门密码，以完成剩余的修改步骤。</div>
              <TextField
                error={newPasswordError}
                variant='standard'
                autoFocus
                type='password'
                fullWidth
                label='新开门密码'
                value={newPassword}
                onChange={this.handleNewChange}
                helperText={newPasswordError ? '密码错误' : ''}
              />
            </div>
          )}
          {step === 'new' && !anchorCorrupt && (
            <div className='reset-btns'>
              <Button onClick={() => this.setState({ showFormatGuide: !showFormatGuide })} size='small' variant='outlined'>忘记新密码？</Button>
              <Button onClick={this.handleVerifyNew} disabled={!newPassword} color='primary' size='large' variant='contained'>验证并继续</Button>
            </div>
          )}
          {step === 'old' && !anchorCorrupt && (
            <div>
              <div className='setting-remark'>检测到部分帐号仍为旧密码加密，请输入旧的开门密码以完成修改。</div>
              <TextField
                error={oldPasswordError}
                variant='standard'
                autoFocus
                type='password'
                fullWidth
                label='旧的开门密码'
                value={oldPassword}
                onChange={this.handleOldChange}
                helperText={oldPasswordError ? '密码错误' : ''}
              />
            </div>
          )}
          {step === 'old' && !anchorCorrupt && (
            <div className='reset-btns'>
              <Button onClick={this.handleVerifyOld} disabled={!oldPassword} color='primary' size='large' variant='contained'>完成修改</Button>
            </div>
          )}
          {(anchorCorrupt || showFormatGuide) && (
            <Alert severity={anchorCorrupt ? 'error' : 'warning'}>
              {anchorCorrupt
                ? '开门密码数据已损坏，无法自动恢复。可在 uTools「帐号与数据 → 密码管理器」中格式化本插件数据后重新开始。'
                : '忘记新密码时，未完成的修改无法恢复，其中尚未改写的数据仍可用旧开门密码解锁。可在 uTools「帐号与数据 → 密码管理器」中格式化本插件数据后重新开始（开启云同步时格式化将同步删除云端数据且不可恢复，请务必先知悉）。'}
            </Alert>
          )}
        </div>
      </div>
    )
  }
}
