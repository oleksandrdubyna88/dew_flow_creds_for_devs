# The clients of a bridged database query on Windows, and the socat that carries their one connection (issue #519).
#
# The query runs in a container of this image with no network: psql (PostgreSQL), Oracle's mysql (MySQL and MariaDB) and the ODBC sqlcmd (SQL Server).
# `wslc build` makes it from this file on the person's computer. The extension checks each client's version line before it serves it
# (`bridgedDbProfile.ts`, the `container` rows), so a changed version here needs a changed row there.
#
# Every version is fixed. Ubuntu's archive removes old packages, so they come from snapshot.ubuntu.com at one date; Microsoft's repository keeps its own.
# apt checks Ubuntu's signature on everything it takes. The first install does not check the snapshot server's TLS certificate, because the base has no CA list yet.
FROM ubuntu@sha256:562111b88caa79c71391c0c4d3c2114a7d5c35915c20561fd893cb1e07929e6b

RUN set -eu; export DEBIAN_FRONTEND=noninteractive ACCEPT_EULA=Y; cd /tmp; rm -f /etc/apt/sources.list.d/*; \
    for suite in noble noble-updates noble-security; do \
      echo "deb [arch=amd64 signed-by=/usr/share/keyrings/ubuntu-archive-keyring.gpg] https://snapshot.ubuntu.com/ubuntu/20261228T000000Z $suite main universe"; \
    done > /etc/apt/sources.list; \
    apt-get -o Acquire::https::Verify-Peer=false update; \
    apt-get -o Acquire::https::Verify-Peer=false install -y --no-install-recommends ca-certificates=20261130ubuntu0.24.04.1; \
    /usr/lib/apt/apt-helper download-file https://packages.microsoft.com/keys/microsoft.asc /usr/share/keyrings/microsoft-prod.asc \
      SHA256:2fa9c05d591a1582a9aba276272478c262e95ad00acf60eaee1644d93941e3c6; \
    echo "deb [arch=amd64 signed-by=/usr/share/keyrings/microsoft-prod.asc] https://packages.microsoft.com/ubuntu/24.04/prod noble main" > /etc/apt/sources.list.d/microsoft.list; \
    apt-get update; \
    apt-get install -y --no-install-recommends \
      msodbcsql18=18.7.1.1-1 mssql-tools18=18.7.1.1-1 unixodbc=2.3.12-1ubuntu0.24.04.1 libgssapi-krb5-2=1.20.1-6ubuntu2.13 \
      libpq5=16.16-0ubuntu0.24.04.1 libreadline8t64=8.2-4build1 libedit2=3.1-20230828-1build1 \
      socat=1.8.0.0-4ubuntu0.1 libnss-wrapper=1.1.15-2; \
    # The one program of each package: psql's package would bring Perl, mysql's brings 50 MB of other tools.
    apt-get download postgresql-client-16=16.16-0ubuntu0.24.04.1 mysql-client-core-8.0=8.0.46-0ubuntu0.24.04.6; \
    mkdir -p /opt/creds; \
    dpkg-deb --fsys-tarfile postgresql-client-16_*.deb | tar -x -C /opt/creds --strip-components=6 ./usr/lib/postgresql/16/bin/psql; \
    dpkg-deb --fsys-tarfile mysql-client-core-8.0_*.deb | tar -x -C /opt/creds --strip-components=3 ./usr/bin/mysql; \
    # A public key whose private half is thrown away here. Without TLS a server can ask mysql for the password under an RSA key; mysql then uses this one,
    # never the server's own.
    openssl genrsa 2048 | openssl pkey -pubout -out /opt/creds/nobodys-key.pem; \
    rm -rf /tmp/*.deb /var/lib/apt/lists/* /var/cache/apt/*.bin; \
    chmod -R a+rX /opt/creds

USER 65534:65534
ENTRYPOINT []
CMD ["/opt/creds/psql", "--version"]
