// 开门密码数据访问点（方案 4.1.2）：文档 _id 与结构收口一处，加密栈演进时单点调整
export const PASS_DOC_ID = 'passdoc'

// 改密三步提交的中断锚点文档 _id（方案 4.2.7）：结构与 passdoc 相同，正常态不存在
export const PASS_DOC_NEW_ID = 'passdoc.new'

// passdoc 文档的哈希字段清单：写库时显式拷贝，避免带入源文档的 _id/_rev
const PASS_BODY_FIELDS = ['v', 'kdf', 'salt', 'N', 'r', 'p', 'dkLen', 'verifier']

export const getPassDoc = () => window.utools.db.get(PASS_DOC_ID)

export const getPassDocNew = () => window.utools.db.get(PASS_DOC_NEW_ID)

export const pickPassBody = (doc) => {
  const body = {}
  PASS_BODY_FIELDS.forEach(f => { body[f] = doc[f] })
  return body
}

// 三步提交第 ③ 步的统一实现（方案 4.2.7，Reset 与恢复模式共用）：
// 以 newBody 切换 passdoc 本体（携带 currentRev；conflict 重取 _rev 重试一次；
// 另一端已格式化导致重取为 null 时返回 null，由调用方保留锚点走恢复路径），
// 随后删除锚点（删除失败仅告警不阻断，残余锚点由下次恢复模式幂等清理）
export const commitPassDocSwitch = (newBody, currentRev) => {
  let putDoc = { _id: PASS_DOC_ID, ...newBody }
  if (currentRev) putDoc._rev = currentRev
  let putResult = window.utools.db.put(putDoc)
  if (putResult.error && putResult.name === 'conflict') {
    const latest = getPassDoc()
    if (!latest) return null
    putDoc = { _id: PASS_DOC_ID, ...newBody, _rev: latest._rev }
    putResult = window.utools.db.put(putDoc)
  }
  if (putResult.error) return null
  const anchor = getPassDocNew()
  if (anchor) {
    const rmResult = window.utools.db.remove({ _id: PASS_DOC_NEW_ID, _rev: anchor._rev })
    if (rmResult.error) {
      console.warn('[passDoc] 锚点删除失败，残余由下次恢复清理', rmResult)
    }
  }
  return true
}
