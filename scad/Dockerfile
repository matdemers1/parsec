# OpenSCAD for generated libraries (PARSEC-T-11.1): renders gridfinity-rebuilt-openscad (MIT, Kenneth Hodson), which
# is mounted read-only at /gen from /tank/parsec/generators. A development build, pinned: its Manifold backend renders a
# bin in a fraction of a second where the 2021 release takes minutes.
FROM openscad/openscad:dev.2026-10-26
RUN apt-get update && apt-get install -y --no-install-recommends python3 && rm -rf /var/lib/apt/lists/*
RUN useradd -m -u 1000 -s /bin/sh scad
COPY server.py /opt/scad/server.py
USER 1000
# OpenSCAD keeps its settings under $HOME; the container is read-only apart from /tmp.
ENV HOME=/tmp
WORKDIR /tmp
EXPOSE 8797
HEALTHCHECK --interval=30s --timeout=5s CMD python3 -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8797/healthz', timeout=4)"
CMD ["python3", "/opt/scad/server.py"]
