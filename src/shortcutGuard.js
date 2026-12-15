// 快捷键治理的唯一判定点：只读 DOM 现状，不持有状态、不依赖 React。
// 账号列表方向键（AccountArea / Search）与复制快捷键（AccountForm）共用，
// 避免各处判定规则不一致导致「输入框内按方向键切换账号」一类缺陷复发

// 焦点是否落在应该独占方向键的控件上。
// 判定目的不是「能打字」而是「方向键该归控件」：radio 切换选项、range 调节值同样消费方向键，
// 因此任意 INPUT 一律为真，宁可让列表快捷键在控件上不响应，也不能抢走控件自己的方向键
export const isEditableTarget = (target) => {
  if (!target || typeof target.nodeName !== 'string') return false
  const tag = target.nodeName
  if (tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'INPUT') return true
  return target.isContentEditable === true
}

// 是否有 MUI 模态层打开：Dialog / Popover / Menu 的根节点都带 MuiModal-root 类，
// 关闭且退场动画结束后节点不再渲染（项目内所有弹窗均未开启 keepMounted）。
// 注意：后续新增弹窗不得设置 keepMounted，否则该类名常驻 DOM，账号快捷键会永久失效
export const hasOpenModal = () => document.querySelector('.MuiModal-root') !== null
