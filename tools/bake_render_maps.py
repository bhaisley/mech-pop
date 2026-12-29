"""Bake log-radiance GGX environments and packed material maps for the Three.js game.

Run with a directory of 1K Radiance HDR files from Poly Haven. See docs/RENDERING.md.
The generated WebPs ship with the game. No converter or remote source is needed at runtime.
"""
import argparse
from functools import lru_cache
from pathlib import Path
import re

import numpy as np
from PIL import Image


ASSETS = Path(__file__).resolve().parents[1] / "docs/game/assets"
LIGHTING = ASSETS / "lighting"
PI = np.pi
ROUGHNESS = [0, 0.16, 0.30, 0.46, 0.68, 1]

# Source HDR, yaw, RGB cast, mean incident radiance, and the two practical light banks.
# The diffuse sky and reflectors are baked here. The shadow-casting key is evaluated
# separately so that the captured sun does not create a second unshadowed key.
PROBES = {
    "hangar": ("studio_small_08", 48, "d9e8ff", .53, "c0edff", "ffe6be"),
    "skyport": ("kloofendal_48d_partly_cloudy_puresky", 60, "c4e4ff", .58, "b3efff", "ffedce"),
    "neon_alley": ("shanghai_bund", 122, "939bff", .33, "fe4fa9", "48eeff"),
    "junk_fields": ("kloppenheim_06_puresky", 208, "ffd49c", .46, "ffae5f", "9ee1e6"),
    "blossom_core": ("qwantani_dawn_puresky", 18, "ffe0ed", .55, "ff99cb", "abfff0"),
    "reactor_ring": ("empty_warehouse_01", 295, "95baff", .34, "38e7ff", "ff9356"),
    "tideglass_station": ("empty_warehouse_01", 78, "68d8ec", .36, "49ffc9", "65baff"),
    "cinder_foundry": ("industrial_workshop_foundry", 195, "ff9667", .39, "ff640e", "ffcd60"),
    "aurora_relay": ("qwantani_dawn_puresky", 274, "8b9cfa", .38, "5bffbc", "ee71d8"),
}


def decode(path):
    """Read standard -Y +X, four-channel scanline RLE Radiance RGBE."""
    data = path.read_bytes()
    header = re.search(rb"FORMAT=32-bit_rle_rgbe\s+-Y (\d+) \+X (\d+)\r?\n", data[:4096])
    if not header:
        raise ValueError(f"Expected a Radiance HDR with -Y +X orientation in {path}")
    h, w = map(int, header.groups())
    offset = header.end()
    image = np.empty((h, w, 4), np.uint8)
    for row in image:
        if data[offset:offset+4] != bytes((2, 2, w >> 8, w & 255)):
            raise ValueError(f"Invalid Radiance scanline at {offset}")
        offset += 4
        for channel in range(4):
            x = 0
            while x < w:
                run = data[offset]
                offset += 1
                length = run - 128 if run > 128 else run
                if not 0 < length <= w - x:
                    raise ValueError(f"Invalid Radiance packet at {offset}")
                if run > 128:
                    row[x:x+length, channel] = data[offset]
                    offset += 1
                else:
                    row[x:x+length, channel] = np.frombuffer(data, np.uint8, length, offset)
                    offset += length
                x += length
    exponent = image[:, :, 3:].astype('i4')
    return np.ldexp(image[:, :, :3].astype('f') + .5, exponent - 136) * (exponent != 0)


def tint(hex_rgb):
    return (np.array(list(bytes.fromhex(hex_rgb)), dtype='f') / 255.0) ** 1.45


def environment(name, directory):
    source, yaw, colour, intensity, edge, bounce = PROBES[name]
    hdr = decode(directory / (source + "_1k.hdr"))
    h, w = hdr.shape[:2]
    hdr = np.roll(hdr, round(w * yaw / 360), axis=1)
    y, x = np.mgrid[:h, :w].astype('f')
    lat, lon = (0.5 - (y + .5)/h) * PI, ((x + .5)/w - .5) * (2 * PI)
    sky_weight = np.cos(lat) * (lat > 0)
    rgb_mean = (hdr * sky_weight[:, :, None]).sum((0, 1)) / sky_weight.sum()
    # Preserve coloured bounces without allowing a single saturated channel to dominate.
    hdr *= tint(colour) / np.maximum(.60 * rgb_mean + .40 * rgb_mean.mean(), 1.e-6)
    hdr /= 1.0 + hdr.max(axis=2, keepdims=True) / 22
    hdr *= intensity / ((hdr.mean(axis=2) * sky_weight).sum() / sky_weight.sum())
    if 'puresky' in source:
        hdr = np.where((lat > 0)[:, :, None], hdr, hdr[::-1] * (.08 + .16 * np.cos(lat)[:, :, None]**6))
    if name != 'hangar':
        # The horizon in the material response follows the actual art seen behind the fight.
        plate = Image.open(ASSETS / 'stages' / (name + '.webp')).convert('RGB')
        plate = np.asarray(plate.resize((w, h), Image.Resampling.LANCZOS), dtype='f') / 255
        u = (.5 + .5 * np.cos(lon*2.0)) * (w-1)
        v = np.clip(.62 - lat * 1.28, 0, 1) * (h-1)
        horizon = plate[v.astype(int), u.astype(int)] ** 2.2
        band = np.exp(-((lat - .03) / .31)**2)[:, :, None]
        hdr = hdr * (1 - .60 * band) + horizon * band * (.84 + .65 * intensity)

    def softbox(azimuth, elevation, width, height, strength, rgb, roll=0):
        dx = (lon - np.deg2rad(azimuth) + PI) % (PI*2) - PI
        dy = lat - np.deg2rad(elevation) - roll * dx
        falloff = np.maximum(abs(dx) / np.deg2rad(width), abs(dy) / np.deg2rad(height))
        hdr[:] += np.clip((1.05 - falloff) * 9, 0, 1)[:, :, None] * tint(rgb) * strength

    # Narrow strip reflections describe the rolled edges of a painted shell.
    scale = 1.0 if name == 'hangar' else .70
    softbox(133, 43, 25, 4, 7.2 * scale, "fff4e1", -.18)
    softbox(133, 33, 25, 1.3, 4.1 * scale, "fff4e1", -.18)
    softbox(16, 20, 4, 28, 8.7 * scale, edge)
    softbox(-32, 36, 31, 3, 11.5 * scale, edge, .18)
    softbox(-132, 22, 6, 34, 7.5 * scale, bounce)
    softbox(75, -21, 22, 1.1, 3.2 * scale, bounce)
    return hdr.astype('f')


@lru_cache(maxsize=None)
def taps(width, roughness):
    """Low-discrepancy importance samples for the GGX split-sum lighting term."""
    height = width // 2
    samples = min(2048, 32768 // width)
    j = np.arange(samples, dtype='f')
    phi = j * 2.39996323
    u = (j + .5) / samples
    nh = np.sqrt((1-u) / (1+(roughness**4-1)*u))
    nl = 2 * nh**2 - 1
    keep = nl > 0
    sin = 2 * np.sqrt(1-nh*nh) * nh
    l = np.stack([sin * np.cos(phi), sin * np.sin(phi), nl], axis=-1)[keep]
    weights = nl[keep] / nl[keep].sum()
    y, x = np.mgrid[:height, :width].astype('f')
    lat = (.5 - (y.ravel()+.5)/height) * PI
    lon = ((x.ravel()+.5)/width - .5) * (2 * PI)
    n = np.stack([np.cos(lon)*np.cos(lat), np.sin(lat), np.sin(lon)*np.cos(lat)], axis=1)
    t = np.stack([-np.sin(lon), np.zeros_like(lat), np.cos(lon)], axis=1)
    b = np.cross(t, n)
    return np.stack([t, b, n], axis=1), l, weights


def prefilter(image, width, roughness):
    h, w = image.shape[:2]
    if not roughness:
        return image.reshape(width//2, h//(width//2), width, w//width, 3).mean((1,3))
    basis, samples, weights = taps(width, roughness)
    result = np.empty((len(basis), 3), dtype='f')
    for start in range(0, len(basis), 512):
        local = basis[start:start+512]
        rays = samples @ local
        # Linear interpolation across the left/right equirectangular seam.
        u = (np.arctan2(rays[:,:,2], rays[:,:,0])/(2*PI)+.5)*w - .5
        v = np.clip(np.arccos(np.clip(rays[:,:,1], -1, 1)) / PI * h - .5, 0, h-1.001)
        i = np.floor(u).astype('i4')
        j = np.floor(v).astype('i4')
        fx, fy = (u-i)[:,:,None].astype('f'), (v-j)[:,:,None].astype('f')
        a = image[j,i%w]*(1-fx) + image[j,(i+1)%w]*fx
        b = image[j+1,i%w]*(1-fx) + image[j+1,(i+1)%w]*fx
        result[start:start+len(local)] = ((a*(1-fy)+b*fy)*weights[None,:,None]).sum(axis=1)
    return result.reshape(width//2, width, 3)


def bake_probe(name, directory):
    hdr = environment(name, directory)
    atlas = np.zeros((504, 514, 3), np.uint8)
    y = 0
    for level, rough in enumerate(ROUGHNESS):
        w = 512 >> level
        radiance = prefilter(hdr, w, rough)
        # Duplicate one column across each seam before encoding 16 stops in log2.
        values = np.pad(radiance, ((0,0), (1,1), (0,0)), mode='wrap')
        log_colour = (np.log2(values+2.0**-11) + 11.0) / 16.0
        atlas[y:y+w//2,:w+2] = np.rint(255*np.clip(log_colour, 0, 1)).astype('u1')
        y += w//2
    Image.fromarray(atlas).save(LIGHTING / (name + '.webp'), lossless=True, method=6)
    print(name, 'peak radiance', round(float(hdr.max()),2), flush=True)


def material_maps():
    """Seamless finish tiles. RG encodes tangent slopes, B is perceptual roughness."""
    size = 256
    rng = np.random.default_rng(44081)

    def noise(w, h):
        src = rng.standard_normal((h,w)).astype('f')
        # Pad a periodic lattice for bicubic filtering across the boundary.
        pad = np.pad(src, 2, mode='wrap')
        img = Image.fromarray(pad).resize((size,size), Image.Resampling.BICUBIC, box=(2,2,w+2,h+2))
        return np.asarray(img)

    y,x = np.mgrid[:size,:size].astype('f') / size
    def scuffs(count, long):
        lines = np.zeros_like(x)
        for _ in range(count):
            cx,cy = rng.random(2)
            angle = rng.normal(0,.11) if long else rng.uniform(0,PI)
            dx,dy = (x-cx+.5)%1-.5, (y-cy+.5)%1-.5
            u = dx*np.cos(angle)+dy*np.sin(angle)
            v = dy*np.cos(angle)-dx*np.sin(angle)
            length = rng.uniform(.03,.34) * (1 if long else .45)
            width = rng.uniform(.0009,.003)
            lines += np.maximum(0,1-np.abs(v)/width-np.square(u/length)) * rng.uniform(.3,1)
        return lines

    grain = noise(size,size)
    orange_peel = noise(142,142)
    brush = noise(8,size)
    wear = noise(13,13)
    fine = scuffs(75,False)
    long = scuffs(64,True)
    def save(name,height,roughness):
        sx = np.roll(height,1,axis=1) - np.roll(height,-1,axis=1)
        sy = np.roll(height,1,axis=0) - np.roll(height,-1,axis=0)
        data = np.stack((.5+.5*sx,.5+.5*sy,roughness),axis=-1)
        tile = np.rint(np.clip(data,0,1)*255).astype('u1')
        Image.fromarray(tile).save(LIGHTING / (name+'.webp'), lossless=True, method=6)

    save('enamel', .012*grain + .024*orange_peel + .057*wear - .116*fine,
         .31 + .025*grain + .044*wear + .19*fine)
    save('alloy', .012*grain + .044*brush - .125*long - .12*fine,
         .39 + .033*grain + .049*brush + .042*wear + .19*long)
    grit = .022*grain+.042*orange_peel + .075*noise(32,32)
    save('deck', grit-.21*long-.125*fine,
         .50+.038*grain+.06*wear+.09*long-.07*fine+.034*brush)

    # A periodic light mask. Trace a sheet of parallel rays through a ripple
    # field with the small-angle approximation to refraction into water. Where
    # rays converge on the receiving plane the caustic becomes brighter.
    rays = size * 6
    v,u = np.mgrid[:rays,:rays].astype('f') / rays
    dx,dy = np.zeros_like(u),np.zeros_like(v)
    for _ in range(22):
        k,l = rng.integers(-9,10,2)
        length = np.hypot(k,l)
        if length < 1:
            continue
        slope = np.cos((u*k+v*l+rng.random())*2*PI)*.009/(length**1.5)
        dx += k*slope
        dy += l*slope
    def index(a):
        return (a*size).astype('i') % size
    bins = index((v+dy)%1)*size + index((u+dx)%1)
    caustic = np.bincount(bins.ravel(),minlength=size*size).reshape(size,size) / 36.
    for axis in (0,1):
        caustic = .5*caustic + .25*(np.roll(caustic,1,axis)+np.roll(caustic,-1,axis))
    air = .5+.12*noise(10,8)+.085*noise(19,16)+.048*noise(39,29)
    ripple = .5+.14*noise(9,4)+.096*noise(23,7)+.04*noise(43,13)
    mask = np.stack((air,.245*caustic,ripple),axis=-1)
    Image.fromarray(np.rint(np.clip(mask,0,1)*255).astype('u1')).save(
        LIGHTING / 'atmosphere.webp', lossless=True, method=6)


def check_maps():
    """Validate the shipping atlas layout and ranges without source HDR files."""
    for name in PROBES:
        with Image.open(LIGHTING / (name+'.webp')) as image:
            if image.size != (514,504) or image.mode != 'RGB':
                raise ValueError(f'{name} has the wrong atlas format')
            atlas = np.asarray(image)
        y = 0
        for level in range(len(ROUGHNESS)):
            w = 512 >> level
            band = atlas[y:y+w//2,:w+2]
            if not (np.array_equal(band[:,0],band[:,w]) and np.array_equal(band[:,1],band[:,w+1])):
                raise ValueError(f'{name} level {level} breaks at the longitude seam')
            if band.max() == band.min():
                raise ValueError(f'{name} level {level} is flat')
            y += w//2
        if y != atlas.shape[0] or atlas.max() <= 11*255/16:
            raise ValueError(f'{name} is missing levels or highlight range')
    for name in ('enamel','alloy','deck','atmosphere'):
        with Image.open(LIGHTING / (name+'.webp')) as image:
            tile = np.asarray(image)
        if tile.shape != (256,256,3) or np.any(np.std(tile,axis=(0,1)) < 1):
            raise ValueError(f'Invalid packed data in {name}')
        if name != 'atmosphere' and np.max(np.abs(tile[:,:,:2].mean(axis=(0,1))-127.5)) > 1:
            raise ValueError(f'{name} normal map has a directional bias')
    print(f'Checked {len(PROBES)} HDR environments, three materials and one atmosphere map')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path, nargs='?', help='Folder containing the 1K Poly Haven .hdr files')
    parser.add_argument('--probe', choices=list(PROBES), help='Rebake one environment only')
    parser.add_argument('--check', action='store_true', help='Inspect the shipped maps without rebaking')
    args = parser.parse_args()
    if args.check:
        check_maps()
        raise SystemExit()
    if not args.source:
        parser.error('Choose --check or supply the input directory')
    LIGHTING.mkdir(exist_ok=True)
    if not args.probe:
        material_maps()
    for name in ([args.probe] if args.probe else PROBES):
        bake_probe(name, args.source)
    if not args.probe:
        check_maps()
