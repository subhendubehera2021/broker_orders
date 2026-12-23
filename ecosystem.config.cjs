module.exports = {
  apps: [
    {
      name: 'kotakneo-order-position-ws',
      script: './src/index.js',
      cwd: __dirname,
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      watch: false,
      min_uptime: '10s',
      max_restarts: 10,
      restart_delay: 3000,
      max_memory_restart: '250M',
      time: true,
      merge_logs: true,
    },
  ],
};
