import React from 'react'
import { render } from 'react-dom'
import './index.less'
import App from './App'

const root = document.getElementById('root')

render(<App />, root)

// 热更新入口（官方调试文档要求）：仅 webpack serve 构建下生效；
// React 组件变更无 react-refresh，会以整页自动刷新的形式呈现
if (module.hot) {
  module.hot.accept()
}

