"""Normalize Vosk ZIP packages to the tar.gz layout accepted by its WASM worker."""

import gzip
import tarfile
import sys
import zipfile


def repack(source, destination):
    with (
        zipfile.ZipFile(source) as model,
        open(destination, "wb") as target,
        gzip.GzipFile(filename="", fileobj=target, mode="wb", mtime=0) as compressed,
        tarfile.open(fileobj=compressed, mode="w|", format=tarfile.GNU_FORMAT) as archive,
    ):
        for entry in sorted(model.infolist(), key=lambda item: item.filename):
            member = tarfile.TarInfo(entry.filename.rstrip("/"))
            if entry.is_dir():
                member.type = tarfile.DIRTYPE
                member.mode = 0o755
                archive.addfile(member)
            else:
                member.mode = 0o644
                member.size = entry.file_size
                with model.open(entry) as data:
                    archive.addfile(member, data)


if __name__ == "__main__":
    repack(*sys.argv[1:])
