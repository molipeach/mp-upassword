import React from 'react'
import Button from '@mui/material/Button'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogContentText from '@mui/material/DialogContentText'
import DialogTitle from '@mui/material/DialogTitle'

// 隐私政策文案：与 README 的「隐私政策」章节保持一致，修改时两处同步
const privacySections = [
  '数据存储：本插件的所有数据（分组、帐号）仅存储在您本机的 uTools 内置数据库中。除开门密码只保存 bcrypt 哈希外，帐号的标题、用户名、密码、链接、说明字段均以 aes-256-cbc 加密存储。',
  '无任何上传：本插件不包含任何网络上传行为，不连接第三方服务，不收集、不上报任何用户数据。',
  '云端同步：如果您在 uTools 中主动开启「帐号与数据」的云端备份和多端同步（uTools 会员功能），数据将经由 uTools 平台同步上云，该行为由 uTools 平台负责，与本插件无关；不开启则数据仅存本机。',
  '数据的修改与删除：您可以在插件内随时编辑、删除分组与帐号；在 uTools「帐号与数据 → 密码管理器」中执行「格式化」可清空本插件全部数据。已开启云同步时，格式化后云端数据将同步删除且无法恢复，请务必先导出备份。',
  '开门密码：开门密码无法找回，遗忘后只能格式化插件数据重新初始化。',
  '免密进入：开启免密时长后，解锁凭证仅保存在本机内存中，不写入任何文件或数据库，uTools 重启后自动失效。'
]

export default class PrivacyDialog extends React.Component {
  render () {
    const { onClose } = this.props
    return (
      <Dialog open onClose={onClose}>
        <DialogTitle>隐私政策</DialogTitle>
        <DialogContent className='privacy-dialog-content'>
          {privacySections.map((text, index) => (
            <DialogContentText key={index}>{index + 1}. {text}</DialogContentText>
          ))}
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} color='primary'>我已阅读</Button>
        </DialogActions>
      </Dialog>
    )
  }
}
