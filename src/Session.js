// 免密会话模块（模块级单例）
// 约束：凭证（keyIV）只在解锁成功后存在于内存，绝不落盘（localStorage / 文件 / utools.db 均禁止）；
// onPluginOut(false) 后页面 JS 上下文不销毁，模块级变量持续有效；进程结束（isKill=true 或 uTools 退出）
// 后随页面销毁，天然满足「不跨重启」的安全约束。
// 过期判定只依赖「进入插件 / 窗口聚焦」两个时机的惰性校验（restore），不使用任何定时器，
// 规避后台页面定时器被节流导致的判定失效。

// 免密时长白名单（分钟），0 表示关闭；GraceSettingDialog 的选项由此派生，单一事实源
export const GRACE_MINUTES_OPTIONS = [0, 1, 5, 10, 30, 60, 120]

const GRACE_STORAGE_KEY = 'graceminutes'

// 凭证结构：{ keyIV, passHash, anchor, unlocked }
// passHash 绑定解锁时的开门密码哈希，用于作废路径校验；anchor 是最近一次「以解锁态离开」的时间戳（滑动窗口）
let session = null

// 手动解锁成功：建立凭证
const start = (keyIV, passHash) => {
  session = { keyIV, passHash, anchor: Date.now(), unlocked: true }
}

// 失焦自动锁定：仅遮蔽内容，凭证保留，免密期内回焦可自动解锁
const markLocked = () => {
  if (session) session.unlocked = false
}

// 以解锁态离开插件（退出或切换 feature）：刷新滑动窗口计时锚点；
// 未处于解锁态（失焦锁定中）时不刷新，锚点维持最近一次解锁态离开的时刻
const markLeave = () => {
  if (session && session.unlocked) session.anchor = Date.now()
}

// 作废凭证；无凭证时静默返回，避免噪音日志
const clear = (reason) => {
  if (!session) return
  console.warn('[Session] 免密凭证作废：' + reason)
  session = null
}

// 惰性校验唯一入口：通过则返回 keyIV 并恢复解锁态标记（幂等，不消费凭证，重复调用安全）；
// 任一条件失败即作废凭证并返回 null
const restore = (minutes, passHash) => {
  if (!session) return null
  if (!(minutes > 0)) {
    clear('disabled')
    return null
  }
  // 绑定开门密码哈希：修改密码、数据被格式化、多端同步改密都会导致不一致。
  // 此时旧 keyIV 必须作废，杜绝用旧密钥解新密文后把错误数据写回数据库
  if (session.passHash !== passHash) {
    clear('hash-mismatch')
    return null
  }
  if (Date.now() - session.anchor >= minutes * 60 * 1000) {
    clear('expired')
    return null
  }
  // 校验通过与「恢复到解锁态」是同一件事，在此统一置位，
  // 保证手动解锁 / 构造期恢复 / 回焦恢复三条路径的解锁态语义一致
  session.unlocked = true
  return session.keyIV
}

// 读取免密时长设置（dbStorage 与数据库行为一致，随 uTools 数据同步，多端一致）。
// 客户端过旧（无 dbStorage）或读取异常时按「关闭」处理，保证功能降级不报错
const getGraceMinutes = () => {
  try {
    if (typeof window.utools.dbStorage === 'undefined' || typeof window.utools.dbStorage.getItem !== 'function') {
      console.warn('[Session] 当前 uTools 客户端不支持 dbStorage，免密功能按关闭处理')
      return 0
    }
    const value = window.utools.dbStorage.getItem(GRACE_STORAGE_KEY)
    if (value === null || value === undefined) return 0
    if (GRACE_MINUTES_OPTIONS.includes(value)) return value
    console.warn('[Session] graceminutes 出现非白名单值：' + value + '，按关闭处理')
    return 0
  } catch (e) {
    console.warn('[Session] 读取免密时长设置失败，按关闭处理', e)
    return 0
  }
}

// 保存免密时长设置；调用方负责 catch 后的用户提示
const saveGraceMinutes = (minutes) => {
  window.utools.dbStorage.setItem(GRACE_STORAGE_KEY, minutes)
}

export default { start, markLocked, markLeave, clear, restore, getGraceMinutes, saveGraceMinutes }
