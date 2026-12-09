FROM node:22-slim

# ffmpeg splits incoming videos into audio + frames for the AI.
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*

WORKDIR /app
ENV NODE_ENV=development

COPY package.json ./
RUN npm install --no-audit --no-fund

COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

ENV NODE_ENV=production
ENV AUTH_DIR=/data/auth_sessions
ENV PORT=4000
EXPOSE 4000

CMD ["node", "dist/index.js"]
