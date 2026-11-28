FROM postgres:18-alpine

RUN apk add --no-cache openssl
COPY docker/postgres/init-ssl.sh /usr/local/bin/init-ssl.sh
RUN chmod 0755 /usr/local/bin/init-ssl.sh

ENTRYPOINT ["/usr/local/bin/init-ssl.sh"]
CMD ["postgres"]
