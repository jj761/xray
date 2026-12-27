# Database backup job: pg_dump to Cloudflare R2 with rclone (PLAN.md section 15.3). Built on
# the same Postgres image as the database, so pg_dump always matches the server version.
FROM postgres:16-alpine
RUN apk add --no-cache rclone
COPY backup.sh /usr/local/bin/backup.sh
USER postgres
ENTRYPOINT ["/bin/sh", "/usr/local/bin/backup.sh"]
