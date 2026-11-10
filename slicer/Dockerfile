# Bambu Studio's CLI, headless, for slicing parts on Nebula (PARSEC-REQ-023, PARSEC-T-6.1).
# Build context: a folder holding this file and BambuStudio.AppImage (the official ubu24 release, checksum-verified by
# slicer/build.sh). The AppImage is extracted at build time, so no FUSE is needed to run it.
FROM ubuntu:24.04
ENV DEBIAN_FRONTEND=noninteractive LANG=C.UTF-8
RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates libgtk-3-0t64 libwebkit2gtk-4.1-0 libgl1 libegl1 libglu1-mesa libosmesa6 libgstreamer1.0-0 \
      libgstreamer-plugins-base1.0-0 libsecret-1-0 fonts-dejavu-core python3 \
    && rm -rf /var/lib/apt/lists/*
COPY BambuStudio.AppImage /tmp/BambuStudio.AppImage
RUN chmod +x /tmp/BambuStudio.AppImage && cd /opt && /tmp/BambuStudio.AppImage --appimage-extract >/dev/null \
    && mv squashfs-root bambu && chmod -R a+rX /opt/bambu && rm /tmp/BambuStudio.AppImage
RUN useradd -m -u 1000 -s /bin/sh slicer 2>/dev/null || usermod -l slicer -d /home/slicer -m $(getent passwd 1000 | cut -d: -f1)
COPY server.py /opt/slicer/server.py
USER 1000
WORKDIR /tmp
EXPOSE 8796
HEALTHCHECK --interval=30s --timeout=5s CMD python3 -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8796/healthz', timeout=4)"
CMD ["python3", "/opt/slicer/server.py"]
