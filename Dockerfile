FROM mcr.microsoft.com/playwright:v1.66.1-noble

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

ENV CHECKOUTPULSE_OUT=/reports
ENTRYPOINT ["node", "dist/cli/index.js"]
CMD ["help"]
