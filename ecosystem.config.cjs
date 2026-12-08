module.exports = {
  apps: [
    {
      name: "delta-private-ws-demo",
      script: "./test-delta-private-ws.js",
      cwd: __dirname,
      node_args: "--env-file=.env",
      env: {
        DELTA_WS_ENVIRONMENT: "demo"
      }
    },
    {
      name: "delta-private-ws-production",
      script: "./test-delta-private-ws.js",
      cwd: __dirname,
      node_args: "--env-file=.env.production",
      env: {
        DELTA_WS_ENVIRONMENT: "production"
      }
    }
  ]
};
