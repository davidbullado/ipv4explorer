var path = require('path');

module.exports = {
  entry: './client/javascripts/app.ts',
  mode: 'development',
  output: {
    path: path.resolve(__dirname, 'dist'),
    filename: 'bundle.js',
    // Bundle absolute resource paths in the source-map,
    // so VSCode can match the source file.
    devtoolModuleFilenameTemplate: '[absolute-resource-path]',
    library: { name: 'ui', type: 'var' }
  },
  resolve: {
    // Add '.ts' and '.tsx' as a resolvable extension.
    extensions: [".webpack.js", ".web.js", ".ts", ".tsx", ".js"]
  },
  module: {
    rules: [{
      test: /\.pug$/,
      use: ['html-loader', 'pug-plain-loader']
    },{
      test: /\.tsx?$/, loader: "ts-loader"
    },{
      test: /\.css$/,
      use: ['style-loader', 'css-loader']
    },{
      test: /\.(svg|gif|png|eot|woff|ttf)$/,
      type: 'asset/inline'
    }]
  },
  devtool: 'cheap-source-map'
};
