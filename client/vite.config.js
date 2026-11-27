import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    host: "0.0.0.0",
    port: 5173,
    strictPort: true,
    // Browser requests stay on the website's origin (e.g. http://192.168.1.25:5173).
    // Vite, running on the host computer, forwards them to its local backend.
    proxy: {
      "/api": {
        target: "http://127.0.0.1:4000",
        changeOrigin: true,
        secure: false,
        configure(proxy) {
          proxy.on("proxyReq", (proxyReq, req) => {
            proxyReq.setHeader("X-Forwarded-Host", req.headers.host || "localhost:5173");
            proxyReq.setHeader("X-Forwarded-Proto", "http");
          });
        }
      }
    }
  },
  preview: {
    host: "0.0.0.0",
    port: 4173,
    strictPort: true,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:4000",
        changeOrigin: true,
        secure: false,
        configure(proxy) {
          proxy.on("proxyReq", (proxyReq, req) => {
            proxyReq.setHeader("X-Forwarded-Host", req.headers.host || "localhost:5173");
            proxyReq.setHeader("X-Forwarded-Proto", "http");
          });
        }
      }
    }
  }
});
