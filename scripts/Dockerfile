# Build environment for the GlaceOS ISO: scripts/build-iso.sh --docker
FROM debian:trixie
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      live-build debootstrap squashfs-tools xorriso mtools dosfstools \
      grub-efi-amd64-bin grub-pc-bin syslinux-common isolinux \
      ca-certificates cpio zstd \
 && rm -rf /var/lib/apt/lists/*
