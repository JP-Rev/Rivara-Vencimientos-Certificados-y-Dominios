# ---- build del front ----
FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY index.html vite.config.js ./
COPY public ./public
COPY src ./src
RUN npm run build

# ---- dependencias del server ----
# En capa aparte para que better-sqlite3 compile una sola vez y no arrastre las
# herramientas de build a la imagen final.
FROM node:22-alpine AS deps
WORKDIR /app
RUN apk add --no-cache python3 make g++
COPY server/package*.json ./
RUN npm install --omit=dev

# ---- runtime ----
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=deps /app/node_modules ./node_modules
COPY server/package.json ./package.json
COPY server/src ./src
COPY --from=build /app/dist ./public

# Usuario no-root. El directorio de datos se crea aca con el dueño correcto:
# si lo creara el entrypoint, el bind mount del host ya estaria montado y
# montado como root.
RUN mkdir -p /data && chown -R node:node /data /app
USER node

EXPOSE 80
CMD ["node", "src/index.js"]
