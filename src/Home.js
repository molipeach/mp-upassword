import React from 'react'
import './home.less'
import { HTML5Backend } from 'react-dnd-html5-backend'
import { DndProvider } from 'react-dnd'
import Tree from './Tree'
import AccountArea from './AccountArea'
import Search from './Search'
import SnackbarMessage from './SnackbarMessage'
import ExportDialog from './ExportDialog'
import GraceSettingDialog from './GraceSettingDialog'
import Session from './Session'
import { resolveKeyStaleReason } from './passDoc'

class Home extends React.Component {
  // 卸载守卫：componentWillUnmount 期间不再回调门禁层（避免在已卸载的父组件上 setState）
  unmounting = false
  state = {
    selectedGroupId: '',
    sortedGroup: [],
    searchKey: '',
    snackbarMessage: { key: 0, type: 'info', body: '' },
    exportData: null,
    graceSettingOpen: false,
    graceRemaining: 0
  }

  handleDetectLive = () => {
    // 窗口无焦点 5 分钟，自动退出
    this.detectLiveTimeout = setTimeout(() => {
      this.detectLiveTimeout = null
      this.props.onOut()
    }, 5 * 60 * 1000)
  }

  handleClearDetectLiveTimeout = () => {
    if (!this.detectLiveTimeout) return
    clearTimeout(this.detectLiveTimeout)
    this.detectLiveTimeout = null
  }

  // 免密剩余分钟数（状态行数据源）：挂载、回焦与每 60s 各刷新一次。
  // 值未变化时不提交：无条件 setState 会让整棵 Home 子树重渲染（选中项被重置问题的触发源之一）
  handleGraceTick = () => {
    const graceRemaining = Session.remainingMinutes()
    if (graceRemaining === this.state.graceRemaining) return
    this.setState({ graceRemaining })
  }

  componentDidMount () {
    // 免密剩余时间展示：60s 粒度定时器仅驱动角标刷新（安全判定仍由 Session.restore 惰性完成），
    // 后台节流只会让展示短暂滞后，回焦立即校正
    this.handleGraceTick()
    this.graceTickInterval = setInterval(this.handleGraceTick, 60 * 1000)
    window.addEventListener('focus', this.handleGraceTick)
    const groups = window.utools.db.allDocs('group/')
    const groupDic = {}
    const groupIds = []
    const groupTree = []
    const group2Accounts = {}
    const decryptAccountDic = {}
    if (groups.length > 0) {
      groups.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN', { sensitivity: 'accent' })).forEach(g => { groupDic[g._id] = g })
      groups.forEach(g => {
        if (g.parentId && (g.parentId in groupDic)) {
          if (groupDic[g.parentId].childs) {
            groupDic[g.parentId].childs.push(g)
          } else {
            groupDic[g.parentId].childs = [g]
          }
        } else {
          groupTree.push(g)
        }
        groupIds.push(g._id)
      })
      // 获取数据密钥
      const masterKey = this.props.masterKey
      // 获取所有帐号
      const accounts = window.utools.db.allDocs('account/')
      if (accounts.length > 0) {
        for (const account of accounts) {
          if (account.groupId in group2Accounts) {
            group2Accounts[account.groupId].push(account)
          } else {
            group2Accounts[account.groupId] = [account]
          }
          decryptAccountDic[account._id] = { account }
          if (account.title) {
            try {
              decryptAccountDic[account._id].title = window.services.decryptValue(masterKey, account.title)
            } catch (e) {
              // 解密失败展示占位（方案 4.2.8）：禁止把密文塞进 state，防止密文被当明文二次加密写库
              console.warn('[Home] 帐号字段解密失败', account._id, 'title', e)
              decryptAccountDic[account._id].title = '（无法解密）'
            }
          }
          if (account.username) {
            try {
              decryptAccountDic[account._id].username = window.services.decryptValue(masterKey, account.username)
            } catch (e) {
              console.warn('[Home] 帐号字段解密失败', account._id, 'username', e)
              decryptAccountDic[account._id].username = '（无法解密）'
            }
          }
        }
        for (const groupId in group2Accounts) {
          if (group2Accounts[groupId].length > 1) {
            group2Accounts[groupId] = group2Accounts[groupId].sort((a, b) => a.sort - b.sort)
          }
        }
      }
    }
    this.setState({ groupTree, groupIds, group2Accounts, decryptAccountDic })
    window.addEventListener('blur', this.handleDetectLive)
    window.addEventListener('focus', this.handleClearDetectLiveTimeout)
    // 第三参 isFocus=false：进入插件后不把焦点锁在顶部子输入框，页面才能直接接收方向键与 Ctrl+N；
    // 需要搜索时用户点击子输入框即可（AccountArea 的 Ctrl+N 分支保留 subInputBlur 作兜底）
    window.utools.setSubInput(({ text }) => {
      this.setState({ searchKey: text })
    }, '标题/用户名搜索', false)
  }

  componentWillUnmount () {
    this.unmounting = true
    const { group2Accounts, sortedGroup } = this.state
    // 排序落库写的是整份内存文档：钥匙失效（他端改密/锚点残留）时跳过，
    // 避免用旧钥密文回写覆盖他端的新钥数据
    if (!resolveKeyStaleReason(this.props.verifier) && sortedGroup.length > 0) {
      for (const groupId of sortedGroup) {
        if (groupId in group2Accounts) {
          const length = group2Accounts[groupId].length
          for (let i = 0; i < length; i++) {
            const account = group2Accounts[groupId][i]
            if (account.sort !== i) {
              account.sort = i
              window.utools.db.put(account)
            }
          }
        }
      }
    }
    this.handleClearDetectLiveTimeout()
    clearInterval(this.graceTickInterval)
    window.removeEventListener('blur', this.handleDetectLive)
    window.removeEventListener('focus', this.handleClearDetectLiveTimeout)
    window.removeEventListener('focus', this.handleGraceTick)
  }

  showMessage = (body, type = 'info') => {
    this.setState({ snackbarMessage: { key: Date.now(), body, type } })
  }

  alertDbError = () => {
    this.showMessage('数据写入错误，保存失败', 'error')
  }

  handleGroupUpdate = (node) => {
    const group = { ...node }
    delete group.childs
    const result = window.utools.db.put(group)
    if (result.ok) {
      node._rev = result.rev
    } else {
      this.alertDbError()
    }
  }

  handleGroupCreate = (node, parentNode) => {
    const result = window.utools.db.put({
      _id: 'group/' + Date.now(),
      name: node.name,
      parentId: parentNode ? parentNode._id : ''
    })
    if (result.ok) {
      node._id = result.id
      node._rev = result.rev
    } else {
      this.alertDbError()
    }
  }

  handleGroupDelete = (node) => {
    const result = window.utools.db.remove(node)
    if (result.error) {
      this.alertDbError()
    }
  }

  handleGroupMove = (sourceNode, targeNode) => {
    if (targeNode) {
      sourceNode.parentId = targeNode._id
    } else {
      sourceNode.parentId = ''
    }
    this.handleGroupUpdate(sourceNode)
  }

  handleGroupSelect = (node) => {
    this.setState({ selectedGroupId: node ? node._id : '' })
  }

  handleAccountCreate = () => {
    const { selectedGroupId, group2Accounts, decryptAccountDic } = this.state
    if (!selectedGroupId) return
    // 写库前核对钥匙（含改密锚点）：解锁期间他端改密或出现中断锚点时，旧钥密文不允许落库
    const staleReason = resolveKeyStaleReason(this.props.verifier)
    if (staleReason) {
      this.props.onVerifierMismatch(staleReason)
      return
    }
    const dateNow = Date.now()
    const newAccount = {
      _id: 'account/' + dateNow,
      groupId: selectedGroupId,
      createAt: dateNow
    }
    if (selectedGroupId in group2Accounts) {
      newAccount.sort = group2Accounts[selectedGroupId][group2Accounts[selectedGroupId].length - 1].sort + 1
    } else {
      newAccount.sort = 0
    }
    const result = window.utools.db.put(newAccount)
    if (result.error) {
      return this.alertDbError()
    }
    newAccount._id = result.id
    newAccount._rev = result.rev

    if (selectedGroupId in group2Accounts) {
      group2Accounts[selectedGroupId].push(newAccount)
    } else {
      group2Accounts[selectedGroupId] = [newAccount]
    }
    decryptAccountDic[newAccount._id] = { account: newAccount }
    this.setState({ selectedGroupId })
    // 返回新帐号供 AccountArea 显式选中：未选分组/写库失败的出口返回 undefined，
    // 调用方据此不选中、不聚焦标题框
    return newAccount
  }

  handleAccountUpdate = (account) => {
    // 写库前核对钥匙（含改密锚点）：解锁期间他端改密或出现中断锚点时，
    // 旧钥密文写回会让字段对新密码永久不可解，拒绝写入并回到密码页
    const staleReason = resolveKeyStaleReason(this.props.verifier)
    if (staleReason) {
      if (!this.unmounting) this.props.onVerifierMismatch(staleReason)
      return
    }
    const result = window.utools.db.put(account)
    if (result.ok) {
      account._rev = result.rev
    } else {
      if (result.error && result.name === 'conflict') { // 修改冲突
        const newdoc = window.utools.db.get(account._id)
        if (!newdoc) {
          // 文档已被其他端删除（多端同步场景），无法重试，中断并提示，避免解引用 null 白屏
          return this.alertDbError()
        }
        account._rev = newdoc._rev
        const retry = window.utools.db.put(account)
        if (retry.ok) {
          account._rev = retry.rev
        } else {
          this.alertDbError()
        }
      } else {
        this.alertDbError()
      }
    }
  }

  handleAccountDelete = (account) => {
    const { group2Accounts, decryptAccountDic } = this.state
    const result = window.utools.db.remove(account)
    if (result.error) {
      return this.alertDbError()
    }
    group2Accounts[account.groupId].splice(group2Accounts[account.groupId].indexOf(account), 1)
    if (group2Accounts[account.groupId].length === 0) {
      delete group2Accounts[account.groupId]
    }
    delete decryptAccountDic[account._id]
    this.setState({ selectedGroupId: account.groupId })
  }

  handleAccountGroupChange = (account, targetGroupId) => {
    const group2Accounts = this.state.group2Accounts
    group2Accounts[account.groupId].splice(group2Accounts[account.groupId].indexOf(account), 1)
    if (group2Accounts[account.groupId].length === 0) {
      delete group2Accounts[account.groupId]
    }
    if (targetGroupId in group2Accounts) {
      account.sort = group2Accounts[targetGroupId][group2Accounts[targetGroupId].length - 1].sort + 1
      group2Accounts[targetGroupId].push(account)
    } else {
      account.sort = 0
      group2Accounts[targetGroupId] = [account]
    }
    account.groupId = targetGroupId
    this.handleAccountUpdate(account)
  }

  findGroupById = (id, childs) => {
    for (const c of childs) {
      if (c._id === id) return c
      if (c.childs) {
        return this.findGroupById(id, c.childs)
      }
    }
    return null
  }

  handleExport = (node) => {
    this.setState({ exportData: { group: node } })
  }

  handleOpenGraceSetting = () => {
    this.setState({ graceSettingOpen: true })
  }

  handleCloseGraceSetting = () => {
    this.setState({ graceSettingOpen: false })
    // 设置变更后立即刷新角标（保存 30 分钟这类操作应即时可见）
    this.handleGraceTick()
  }

  render () {
    const { searchKey, selectedGroupId, groupIds, groupTree, group2Accounts, sortedGroup, decryptAccountDic, snackbarMessage, exportData, graceSettingOpen, graceRemaining } = this.state
    if (!group2Accounts) {
      return (
        <div className='home-loading'>
          <div className='home-loading-spinner'>
            <div className='home-loading-bounce1' />
            <div className='home-loading-bounce2' />
            <div className='home-loading-bounce3' />
          </div>
        </div>
      )
    }
    return (
      <div className='home'>
        {searchKey ? (
          <Search
            masterKey={this.props.masterKey}
            onAccountUpdate={this.handleAccountUpdate}
            groupTree={groupTree}
            group2Accounts={group2Accounts}
            decryptAccountDic={decryptAccountDic}
            searchKey={this.state.searchKey}
          />
        ) : (
          <DndProvider backend={HTML5Backend}>
            <div className='home-body'>
              <div>
                {
                  groupTree && (
                    <Tree
                      onUpdate={this.handleGroupUpdate}
                      onDelete={this.handleGroupDelete}
                      onCreate={this.handleGroupCreate}
                      onExport={this.handleExport}
                      onOpenGraceSetting={this.handleOpenGraceSetting}
                      graceRemaining={graceRemaining}
                      onAppend={this.handleAccountGroupChange}
                      onMove={this.handleGroupMove}
                      onSelect={this.handleGroupSelect}
                      groupIds={groupIds}
                      group2Accounts={group2Accounts}
                      groupTree={groupTree}
                    />)
                }
              </div>
              <div>
                <AccountArea
                  masterKey={this.props.masterKey}
                  decryptAccountDic={decryptAccountDic}
                  data={selectedGroupId ? group2Accounts[selectedGroupId] : null}
                  onCreate={this.handleAccountCreate}
                  onUpdate={this.handleAccountUpdate}
                  onDelete={this.handleAccountDelete}
                  sortedGroup={sortedGroup}
                />
              </div>
            </div>
          </DndProvider>
        )}
        <SnackbarMessage message={snackbarMessage} />
        <ExportDialog data={exportData} showMessage={this.showMessage} group2Accounts={group2Accounts} />
        <GraceSettingDialog open={graceSettingOpen} onClose={this.handleCloseGraceSetting} onLockNow={this.props.onLockNow} showMessage={this.showMessage} />
      </div>
    )
  }
}

export default Home
