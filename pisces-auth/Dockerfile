FROM node:22-alpine
WORKDIR /app
COPY server.mjs store.mjs admin-ui.mjs ./
VOLUME ["/app/data"]
EXPOSE 8787
ENV PISCES_AUTH_HOST=0.0.0.0
ENV PISCES_AUTH_PORT=8787
CMD ["node", "server.mjs"]
