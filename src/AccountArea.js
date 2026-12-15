import React from 'react'
import AccountItem from './AccountItem'
import AccountRoot from './AccountRoot'
import AccountForm from './AccountForm'
import Tooltip from '@mui/material/Tooltip'
import AddIcon from '@mui/icons-material/Add'
import RemoveIcon from '@mui/icons-material/Remove'
import IconButton from '@mui/material/IconButton'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogTitle from '@mui/material/DialogTitle'
import Button from '@mui/material/Button'
import { hasOpenModal, isEditableTarget } from './shortcutGuard'

// 帐号选中态持久化键：值为帐号 _id（数字下标在增删、排序、多端同步后会指向别的帐号）
const SELECTED_ID_STORAGE_KEY = 'accountContent.selectedAccountId'

export default class AccountArea extends React.Component {
  isMacOs = window.utools.isMacOs()

  // 列表滚动容器（挂在 .account-list-body 上）：键盘切换后把选中项滚入视野
  listBodyRef = React.createRef()

  // 上一次滚动时的选中项 _id：componentDidUpdate 据此判断是否需要重新滚动
  scrolledForId = null

  // 删除确认框打开时固定的待删帐号标题（实例字段：只用于文案展示，不参与渲染决策）
  deleteTargetTitle = ''

  constructor (props) {
    super(props)
    // 挂载时读一次上次选中的帐号 _id 作为恢复意图。
    // 这里不判断该 _id 是否仍在当前分组内：此刻 data 可能尚未到达，命中与否交给渲染期解析
    this.state = {
      selectedId: window.localStorage.getItem(SELECTED_ID_STORAGE_KEY) || '',
      showDeleteConfirm: false,
      // 删除确认框打开时固定的待删帐号 _id：确认前选中项即使变化，删的也是用户当时看到的那一个
      deleteTargetId: ''
    }
  }

  // 渲染期纯函数：命中则返回其下标，否则退回第 0 项；列表为空返回 -1。
  // 必须是纯函数：父组件每次重渲染都会调用，任何 setState 都会被放大成「父重渲染重置选中」
  resolveSelectedIndex = (data, selectedId) => {
    if (!data || data.length === 0) return -1
    const index = data.findIndex(a => a._id === selectedId)
    return index === -1 ? 0 : index
  }

  // 当前实际选中的帐号 _id：selectedId 失效（删除/移出分组/同步消失）时跟随解析结果
  currentSelectedId = () => {
    const { data } = this.props
    const index = this.resolveSelectedIndex(data, this.state.selectedId)
    return index === -1 ? null : data[index]._id
  }

  keydownAction = (e) => {
    if (e.code === 'ArrowUp' || e.code === 'ArrowDown') {
      // 弹窗打开时账号快捷键一律停用；焦点在输入类元素上时方向键归输入框（移动光标/调节控件）
      if (hasOpenModal() || isEditableTarget(e.target)) return
      const { data } = this.props
      if (!data || data.length < 2) return
      e.preventDefault()
      const current = this.resolveSelectedIndex(data, this.state.selectedId)
      const step = e.code === 'ArrowUp' ? -1 : 1
      this.setState({ selectedId: data[(current + step + data.length) % data.length]._id })
      return
    }
    if (e.code === 'KeyN' && (this.isMacOs ? e.metaKey : e.ctrlKey)) {
      if (hasOpenModal()) return
      e.preventDefault()
      e.stopPropagation()
      window.utools.subInputBlur()
      this.handleCreate()
    }
  }

  componentDidMount () {
    // 废弃的旧键一次性清除，避免与新键并存造成误读
    window.localStorage.removeItem('accountContent.selectedIndex')
    window.addEventListener('keydown', this.keydownAction)
    this.scrolledForId = this.currentSelectedId()
    this.scrollSelectedIntoView()
  }

  componentDidUpdate (prevProps) {
    // 选中项变化或列表整体更换（切分组）时把选中项滚入视野：
    // 滚动容器跨分组复用，不重置的话第 0 项可能落在视口之外
    const id = this.currentSelectedId()
    if (id !== this.scrolledForId || prevProps.data !== this.props.data) {
      this.scrolledForId = id
      this.scrollSelectedIntoView()
    }
  }

  componentWillUnmount () {
    window.removeEventListener('keydown', this.keydownAction)
    window.localStorage.setItem(SELECTED_ID_STORAGE_KEY, this.currentSelectedId() || '')
  }

  // 滚动必须发生在提交之后（本方法只在 cDM/cDU 里调用）；block: nearest 不改动已可见项的滚动位置
  scrollSelectedIntoView = () => {
    const body = this.listBodyRef.current
    const selected = body ? body.querySelector('.account-item-selected') : null
    if (selected) selected.scrollIntoView({ block: 'nearest' })
  }

  handleSelect = (index) => {
    const { data } = this.props
    if (!data || index === this.resolveSelectedIndex(data, this.state.selectedId)) return
    this.setState({ selectedId: data[index]._id })
  }

  handleCreate = () => {
    // onCreate 返回新帐号（未选分组/写库失败时为 undefined）：
    // 选中不依赖 db.put 耗时，也不依赖 createAt 时间窗
    const created = this.props.onCreate()
    if (!created) return
    this.setState({ selectedId: created._id }, () => {
      const titleInput = document.querySelector('#accountFormTitle')
      if (titleInput) titleInput.focus()
    })
  }

  handleCloseDeleteConfirm = () => {
    this.setState({ showDeleteConfirm: false })
  }

  handleShowDeleteConfirm = () => {
    const { data, decryptAccountDic } = this.props
    const index = this.resolveSelectedIndex(data, this.state.selectedId)
    if (index === -1) return
    const account = data[index]
    this.deleteTargetTitle = (decryptAccountDic[account._id] || {}).title || '（无标题）'
    this.setState({ showDeleteConfirm: true, deleteTargetId: account._id })
  }

  handleDelete = () => {
    const { data } = this.props
    this.setState({ showDeleteConfirm: false })
    if (!data) return
    const index = data.findIndex(a => a._id === this.state.deleteTargetId)
    if (index === -1) return
    // 先把选中态落到相邻项再删除：删除后原 _id 已不在列表里，晚一步设置会解析失败退回第 0 项。
    // 优先后一项，删末项时取前一项；两次 setState 由 React 在同一事件内批处理
    const next = data[index + 1] || data[index - 1]
    if (next) this.setState({ selectedId: next._id })
    this.props.onDelete(data[index])
  }

  handleMoveSort = (fromIndex, toIndex) => {
    const { data, sortedGroup } = this.props
    const fromAccount = data[fromIndex]

    data.splice(fromIndex, 1)
    data.splice(toIndex, 0, fromAccount)

    if (!sortedGroup.includes(fromAccount.groupId)) {
      sortedGroup.push(fromAccount.groupId)
    }
    // data 是原地重排，必须显式触发重渲染，否则列表顺序不变；
    // 选中态按 _id 记录，重排后自动跟随，不需要重算下标
    this.forceUpdate()
  }

  render () {
    const { masterKey, data, onUpdate, decryptAccountDic } = this.props
    const { showDeleteConfirm } = this.state
    if (data === null) return false
    // 下标每次渲染现算：父组件重渲染多少次都不会改变选中结果
    const selectedIndex = this.resolveSelectedIndex(data, this.state.selectedId)
    return (
      <div className='account-area'>
        <div className='account-list'>
          <div className='account-list-body' ref={this.listBodyRef}>
            {
              data && (
                <AccountRoot onMove={this.handleMoveSort} index={data.length}>
                  {
                    data.map((a, i) => (
                      <div key={i} onClick={() => this.handleSelect(i)}>
                        <AccountItem onMove={this.handleMoveSort} index={i} isSelected={i === selectedIndex} key={a._id} data={decryptAccountDic[a._id]} />
                      </div>))
                  }
                </AccountRoot>)
            }
          </div>
          <div className='account-list-footer'>
            <Tooltip title={'新增帐号 ' + (this.isMacOs ? '⌘' : 'Ctrl') + '+N'} placement='top'>
              <div>
                <IconButton tabIndex={-1} onClick={this.handleCreate} size='small'>
                  <AddIcon />
                </IconButton>
              </div>
            </Tooltip>
            <Tooltip title='删除帐号' placement='top'>
              <div>
                <IconButton tabIndex={-1} disabled={!data} onClick={this.handleShowDeleteConfirm} size='small'>
                  <RemoveIcon />
                </IconButton>
              </div>
            </Tooltip>
            <Dialog open={showDeleteConfirm} onClose={this.handleCloseDeleteConfirm}>
              <DialogTitle>确认删除帐号「{this.deleteTargetTitle}」？删除后无法恢复</DialogTitle>
              <DialogActions>
                {/* 删除按钮不放 autoFocus：初始焦点落在「取消」上，误按回车走安全分支 */}
                <Button onClick={this.handleCloseDeleteConfirm}>取消</Button>
                <Button onClick={this.handleDelete} color='primary'>删除</Button>
              </DialogActions>
            </Dialog>
          </div>
        </div>
        <div className='account-area-right'>
          {/* AccountForm 以帐号 _id 为 key：切换帐号重建实例，同一帐号的父重渲染不触碰表单 */}
          {data && selectedIndex !== -1 && (
            <AccountForm key={data[selectedIndex]._id} masterKey={masterKey} decryptAccountDic={decryptAccountDic} onUpdate={onUpdate} data={data[selectedIndex]} />
          )}
        </div>
      </div>)
  }
}
