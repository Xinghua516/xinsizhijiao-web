FROM postgres:18-alpine

RUN sed -i 's/dl-cdn.alpinelinux.org/mirrors.tuna.tsinghua.edu.cn/g' /etc/apk/repositories \
    && apk add --no-cache openssl
COPY docker/postgres/init-ssl.sh /usr/local/bin/init-ssl.sh
RUN sed -i 's/\r$//' /usr/local/bin/init-ssl.sh \
    && chmod 0755 /usr/local/bin/init-ssl.sh

ENTRYPOINT ["/usr/local/bin/init-ssl.sh"]
CMD ["postgres"]
