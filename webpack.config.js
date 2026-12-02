const path = require('path')
const outputPath = path.join(__dirname, 'dist')
const CopyWebpackPlugin = require('copy-webpack-plugin')

// 热更新入口地址：npm run serve 时由 CopyWebpackPlugin 注入进 dist/plugin.json；
// 生产构建自动剔除，保证上架包不含开发配置
const DEV_SERVER_ORIGIN = 'http://127.0.0.1:5173'

module.exports = (env, argv) => {
  const isProduction = argv.mode === 'production'
  return {
    target: 'web',
    mode: isProduction ? 'production' : 'development',
    entry: {
      index: './src/index.js'
    },
    output: {
      filename: '[name].js',
      path: outputPath,
      // 构建前清空产物目录：copy 插件只增不减，不 clean 则删源码目录后旧产物（如 bcrypt 二进制）仍会残留入包
      clean: true
    },
    // npm run serve 时生效：静态服务 dist 产物（index.html/logo 等），
    // 编译产物在内存中覆盖同名 index.js 并附带 HMR 客户端
    devServer: {
      host: '127.0.0.1',
      port: 5173,
      static: {
        directory: outputPath
      },
      hot: true
    },
    plugins: [
      new CopyWebpackPlugin({
        patterns: [
          {
            from: 'public',
            to: outputPath,
            // preload.js 必须保持明文可读（审核 2.1 要求）：标记「已压缩」让内置 minimizer 跳过该资产
            info: { minimized: true },
            transform (content, absolutePath) {
              // 仅对 plugin.json 做环境化处理：热更新构建注入 development 入口，其余构建剔除
              if (!absolutePath.endsWith('plugin.json')) {
                return content
              }
              const manifest = JSON.parse(content)
              if (env && env.hot) {
                manifest.development = { main: DEV_SERVER_ORIGIN + '/index.html' }
              } else {
                delete manifest.development
              }
              return JSON.stringify(manifest, null, 2)
            }
          }
        ]
      })
    ],
    performance: {
      hints: false
    },
    module: {
      rules: [
        {
          test: /\.js$/,
          exclude: /node_modules/,
          use: {
            loader: 'babel-loader',
            options: {
              presets: [['@babel/preset-env', { targets: { chrome: 91 } }], '@babel/preset-react'],
              plugins: [
                ['@babel/plugin-proposal-decorators', { legacy: true }],
                '@babel/plugin-proposal-class-properties',
                ['import', { libraryName: '@mui/material', libraryDirectory: 'esm', camel2DashComponentName: false }, 'material'],
                ['import', { libraryName: '@mui/icons-material', libraryDirectory: 'esm', camel2DashComponentName: false }, 'icons']
              ]
            }
          }
        },
        {
          test: /\.(less|css)$/,
          use: [
            {
              loader: 'style-loader'
            },
            {
              loader: 'css-loader',
              options: { url: false }
            },
            {
              loader: 'less-loader'
            }
          ]
        }
      ]
    }
  }
}
