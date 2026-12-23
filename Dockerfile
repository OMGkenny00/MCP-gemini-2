# Playwright image includes Chromium + all system libraries needed to run real Perchance automation.
FROM mcr.microsoft.com/playwright:v1.50.0-noble

ENV NODE_ENV=production
ENV PORT=3000
ENV DATA_DIR=/data
ENV BROWSER_PROFILE_DIR=/data/browser-profile
ENV BROWSER_HEADLESS=true

WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm ci --include=dev || npm install

COPY . .
RUN npm run build

RUN mkdir -p /data/images /data/browser-profile
VOLUME ["/data"]

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["npm", "start"]
