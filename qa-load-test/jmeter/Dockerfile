# Telekocsi – JMeter terhelő konténer (Java 21, így a beépített Groovy is működik)
FROM eclipse-temurin:21-jre

ARG JMETER_VERSION=5.6.3
ENV JMETER_HOME=/opt/apache-jmeter-${JMETER_VERSION}
ENV PATH=${JMETER_HOME}/bin:${PATH}

RUN apt-get update \
 && apt-get install -y --no-install-recommends curl ca-certificates tzdata \
 && rm -rf /var/lib/apt/lists/* \
 && cd /tmp \
 && curl -fsSLO https://archive.apache.org/dist/jmeter/binaries/apache-jmeter-${JMETER_VERSION}.tgz \
 && curl -fsSLO https://archive.apache.org/dist/jmeter/binaries/apache-jmeter-${JMETER_VERSION}.tgz.sha512 \
 && sha512sum -c apache-jmeter-${JMETER_VERSION}.tgz.sha512 \
 && tar -xzf apache-jmeter-${JMETER_VERSION}.tgz -C /opt \
 && rm -f /tmp/apache-jmeter-*

COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN sed -i 's/\r$//' /usr/local/bin/docker-entrypoint.sh && chmod +x /usr/local/bin/docker-entrypoint.sh

# A tesztterv és a CSV-k futáskor kerülnek be: -v <jmeter mappa>:/test:ro
# Az eredmények: -v <eredmény mappa>:/results
WORKDIR /test
ENTRYPOINT ["docker-entrypoint.sh"]
