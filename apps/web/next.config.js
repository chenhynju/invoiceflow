/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  async rewrites() {
    return [{ source: '/api/v1/:path*', destination: (process.env.API_INTERNAL_URL || 'http://127.0.0.1:3010') + '/api/v1/:path*' }];
  },
  // Docker 部署用：产物自带 node_modules 裁剪，next start 免装依赖
  ...(process.env.BUILD_STANDALONE === 'true' ? { output: 'standalone' } : {}),
  // pdfjs-dist 需要转译，避免服务端构建时遇到 ESM 限制
  transpilePackages: ['pdfjs-dist'],
};
module.exports = nextConfig;
