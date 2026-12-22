FROM node:20-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts
COPY server.js stats_integration.js schema.js schema-statements.json migrate.js audioguides.js monthly_templates.js management_report.js rail_stats.js rail_turnouts.js ./
COPY assets ./assets
COPY public ./public
EXPOSE 3000
CMD ["node", "server.js"]
