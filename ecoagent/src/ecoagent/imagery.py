"""影像辅助核对。

第一期只接受「带坐标系 + 有像元大小」的分类栅格做面积核算；其余影像仅作定性阅图。
注意：样例 TIFF 本身未内嵌地理参考，坐标系与像元大小来自影像索引.csv，
因此本模块记录"依据来自索引而非栅格内嵌元数据"这一事实，不把它写成栅格自带。
"""
from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import numpy as np
from PIL import Image

from .model import sha256_file
from .project import ImageAsset


@dataclass
class ClassRaster:
    file: str
    sha256: str
    width: int
    height: int
    pixel_m: float | None
    crs: str
    classes: dict[int, int]
    embedded_georef: bool
    nature: str

    @property
    def pixel_area_m2(self) -> float | None:
        return None if not self.pixel_m else self.pixel_m ** 2

    def area_ha(self, cls: int) -> float | None:
        if self.pixel_area_m2 is None or cls not in self.classes:
            return None
        return self.classes[cls] * self.pixel_area_m2 / 10_000.0

    @property
    def quantifiable(self) -> bool:
        return bool(self.pixel_m) and bool(self.crs)


def read_class_raster(root: Path, asset: ImageAsset) -> ClassRaster | None:
    path = root / asset.file
    if not path.exists():
        return None
    if not path.suffix.lower() in {".tif", ".tiff"}:
        return None
    with Image.open(path) as im:
        array = np.array(im)
        if array.ndim != 2:
            return None
        values, counts = np.unique(array, return_counts=True)
    embedded = any(k in im.info for k in ("geotiff_tags", "ModelPixelScaleTag"))
    pixel = float(asset.pixel_m) if asset.pixel_m else None
    return ClassRaster(
        file=asset.file, sha256=sha256_file(path),
        width=int(array.shape[1]), height=int(array.shape[0]),
        pixel_m=pixel, crs=asset.crs,
        classes={int(v): int(c) for v, c in zip(values, counts)},
        embedded_georef=embedded, nature=asset.nature,
    )


def describe(rasters: list[ClassRaster]) -> dict:
    return {
        "可核算面积": [r.file for r in rasters if r.quantifiable],
        "仅定性": [r.file for r in rasters if not r.quantifiable],
        "栅格内嵌地理参考": {r.file: r.embedded_georef for r in rasters},
    }
