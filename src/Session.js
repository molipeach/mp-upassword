// 免密会话模块（模块级单例）
// 约束：凭证（masterKey）不写任何持久存储（localStorage / 文件 / utools.db 均禁止）；
// sessionStorage 是唯一例外（v1.2 修订）：它随 webContents 会话销毁，语义仍为「不跨进程重启」，
// 仅用于在「页面被宿主重载但进程存活」时恢复会话（方案 9.1.3）。
// 过期判定只依赖「进入插件 / 窗口聚焦」两个时机的惰性校验（restore），不使用任何定时器，
// 规避后台页面定时器被节流导致的判定失效。

// 免密时长白名单（分钟），0 表示关闭；GraceSettingDialog 的选项由此派生，单一事实源
export const GRACE_MINUTES_OPTIONS = [0, 1, 5, 10, 30, 60, 120]

const GRACE_STORAGE_KEY = 'graceminutes'
// sessionStorage 镜像键：masterKey 以 base64 字符串存放（services.encodeKey/decodeKey 显式编解码，
// Buffer 严禁直接 JSON 序列化）；unlocked 是易变标记，不镜像
const SESSION_MIRROR_KEY = 'upassword.grace.session'

// 凭证结构：{ masterKey: Buffer, verifier, anchor, unlocked }
// verifier 绑定解锁时 passdoc 的哈希校验值，用于作废路径校验；anchor 是最近一次「以解锁态离开」的时间戳（滑动窗口）
let session = null

// 诊断日志：定位「免密未生效」类问题的关键依据（页面重载 / 作废原因均可从 console 观察）
const logInfo = (message) => {
  console.info('[Session] ' + message)
}

const logWarn = (message, e) => {
  if (e === undefined) {
    console.warn('[Session] ' + message)
    return
  }
  console.warn('[Session] ' + message, e)
}

// 从 sessionStorage 恢复内存凭证（模块加载时执行一次）
// 恢复后 unlocked=false 起步：重载后的组件树是全新的，须由构造期 restore 校验通过后统一置位
const revive = () => {
  try {
    const raw = window.sessionStorage.getItem(SESSION_MIRROR_KEY)
    if (!raw) return
    let mirror = null
    try {
      mirror = JSON.parse(raw)
    } catch (e) {
      window.sessionStorage.removeItem(SESSION_MIRROR_KEY)
      logWarn('sessionStorage 凭证数据损坏，已丢弃', e)
      return
    }
    if (!mirror || !mirror.masterKey || !mirror.verifier || typeof mirror.anchor !== 'number') {
      window.sessionStorage.removeItem(SESSION_MIRROR_KEY)
      logInfo('sessionStorage 凭证字段不完整，已丢弃')
      return
    }
    const masterKey = window.services.decodeKey(mirror.masterKey)
    if (!masterKey) {
      window.sessionStorage.removeItem(SESSION_MIRROR_KEY)
      logWarn('sessionStorage 凭证密钥解码失败，已丢弃')
      return
    }
    session = { masterKey, verifier: mirror.verifier, anchor: mirror.anchor, unlocked: false }
    logInfo('已从 sessionStorage 恢复免密凭证（页面重载场景）')
  } catch (e) {
    logWarn('sessionStorage 凭证恢复失败，按无凭证处理', e)
  }
}

// 凭证写入 sessionStorage 镜像；sessionStorage 不可用时静默降级为纯内存模式
const mirror = () => {
  try {
    window.sessionStorage.setItem(SESSION_MIRROR_KEY, JSON.stringify({
      masterKey: window.services.encodeKey(session.masterKey),
      verifier: session.verifier,
      anchor: session.anchor
    }))
  } catch (e) {
    logWarn('sessionStorage 镜像写入失败，降级为纯内存模式', e)
  }
}

// 手动解锁成功：建立凭证
const start = (masterKey, verifier) => {
  session = { masterKey, verifier, anchor: Date.now(), unlocked: true }
  mirror()
  logInfo('免密凭证已建立')
}

// 失焦自动锁定：仅遮蔽内容，凭证保留，免密期内回焦可自动解锁
const markLocked = () => {
  if (session) session.unlocked = false
}

// 以解锁态离开插件（退出或切换 feature）：刷新滑动窗口计时锚点；
// 未处于解锁态（失焦锁定中）时不刷新，锚点维持最近一次解锁态离开的时刻；
// 免密已过期的解锁态离开同样不刷新（2026-12-15 D1 边界修订）：过期判定是惰性的，
// 停留在界面期间凭证不会被作废，若无此判断，会出现「状态行已到 0、关闭重开却
// 获得满额免密」的展示与行为矛盾（001 方案 9.7）
const markLeave = () => {
  if (session && session.unlocked) {
    const minutes = getGraceMinutes()
    if (minutes > 0 && Date.now() - session.anchor >= minutes * 60 * 1000) {
      // 已过期：视为锁定态离开，锚点维持不变，下次进入由 restore 判过期并要求输密码；
      // 凭证保留不清除（restore 是过期判定的唯一入口）
      session.unlocked = false
      return
    }
    session.anchor = Date.now()
    mirror()
  }
}

// 作废凭证并清除 sessionStorage 镜像；无凭证时静默返回，避免噪音日志
const clear = (reason) => {
  if (!session) return
  logWarn('免密凭证作废：' + reason)
  session = null
  try {
    window.sessionStorage.removeItem(SESSION_MIRROR_KEY)
  } catch (e) {
    logWarn('sessionStorage 镜像清除失败', e)
  }
}

// 惰性校验唯一入口：通过则返回 masterKey 并恢复解锁态标记（幂等，不消费凭证，重复调用安全）；
// 任一条件失败即作废凭证并返回 null
const restore = (minutes, verifier) => {
  if (!session) return null
  if (!(minutes > 0)) {
    clear('disabled')
    return null
  }
  // 绑定开门密码哈希校验值（verifier）：修改密码、数据被格式化、多端同步改密都会导致不一致。
  // 此时旧 masterKey 必须作废，杜绝用旧密钥解新密文后把错误数据写回数据库
  if (session.verifier !== verifier) {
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
  return session.masterKey
}

// 读取免密时长设置（dbStorage 与数据库行为一致，随 uTools 数据同步，多端一致）。
// 客户端过旧（无 dbStorage）或读取异常时按「关闭」处理，保证功能降级不报错
const getGraceMinutes = () => {
  try {
    if (typeof window.utools.dbStorage === 'undefined' || typeof window.utools.dbStorage.getItem !== 'function') {
      logWarn('当前 uTools 客户端不支持 dbStorage，免密功能按关闭处理')
      return 0
    }
    const value = window.utools.dbStorage.getItem(GRACE_STORAGE_KEY)
    if (value === null || value === undefined || value === '') return 0
    // Number 归一化：宿主可能把数字存读为字符串，归一后统一过白名单
    const minutes = Number(value)
    if (GRACE_MINUTES_OPTIONS.includes(minutes)) return minutes
    logWarn('graceminutes 出现非白名单值：' + value + '，按关闭处理')
    return 0
  } catch (e) {
    logWarn('读取免密时长设置失败，按关闭处理', e)
    return 0
  }
}

// 保存免密时长设置；调用方负责 catch 后的用户提示
const saveGraceMinutes = (minutes) => {
  window.utools.dbStorage.setItem(GRACE_STORAGE_KEY, minutes)
}

// 免密剩余分钟数（纯展示，只读不产生任何作废副作用，安全判定仍归 restore）：
// 无凭证或免密关闭返回 0
const remainingMinutes = () => {
  const minutes = getGraceMinutes()
  if (!session || !(minutes > 0)) return 0
  return Math.max(0, Math.ceil((session.anchor + minutes * 60 * 1000 - Date.now()) / 60000))
}

// 免密凭证绑定的 verifier（只读）：供门禁层在 restore 作废凭证「之前」读取旧绑定值，
// 以区分「凭证因他端改密被作废」与「从未解锁/已过期」，从而在重新进入时说明原因。
// 无凭证返回 undefined；不产生任何作废副作用
const getCredentialVerifier = () => (session ? session.verifier : undefined)

// 模块加载即尝试恢复：覆盖「页面被宿主重载但进程存活」场景
revive()
logInfo('模块初始化' + (session ? '（含恢复凭证）' : ''))

export default { start, markLocked, markLeave, clear, restore, getGraceMinutes, saveGraceMinutes, remainingMinutes, getCredentialVerifier }
