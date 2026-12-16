
FROM node:20-slim
WORKDIR /repo
ENV NODE_ENV=production

COPY . .

RUN npm ci --omit=dev

RUN mkdir -p /repo/uploads

EXPOSE 3000
CMD ["node", "apps/api/dist/index.js"]
