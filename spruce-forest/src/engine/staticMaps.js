import { SURFACES } from '../surfaces.js';

// The mip chain for one layer is contiguous in a DX10 DDS array. BC7 stores
// one 16-byte block per 4×4 texels, including a complete final block at 1×1.
function readBc7Layout(buffer, srgb, layerCount, label) {
  const fail = () => { throw new Error('Invalid BC7 texture array ' + label); };
  if (buffer.byteLength < 148) fail();
  const header = new DataView(buffer);
  const word = offset => header.getUint32(offset, true);
  const width = word(16), height = word(12), levels = word(28);
  if (word(0) !== 0x20534444 || word(4) !== 124 || word(76) !== 32 ||
      word(84) !== 0x30315844 || word(128) !== (srgb ? 99 : 98) ||
      word(132) !== 3 || word(136) !== 0 || word(140) !== layerCount ||
      width < 4 || width % 4 || height < 4 || height % 4 ||
      levels !== 1 + Math.floor(Math.log2(Math.max(width, height)))) fail();

  const mips = [];
  let sliceBytes = 0;
  for (let level = 0; level < levels; level++) {
    const w = Math.max(1, Math.floor(width / 2 ** level));
    const h = Math.max(1, Math.floor(height / 2 ** level));
    const blocksX = Math.ceil(w / 4), blocksY = Math.ceil(h / 4);
    const bytesPerRow = blocksX * 16, bytes = bytesPerRow * blocksY;
    mips.push({level, width: 4 * blocksX, height: 4 * blocksY, offset: sliceBytes, bytesPerRow, bytes});
    sliceBytes += bytes;
  }
  if (148 + layerCount * sliceBytes !== buffer.byteLength) fail();
  return {width, height, levels, mips, sliceBytes};
}

async function loadBc7(device, url, srgb, layerCount) {
  const response = await fetch(url);
  if (!response.ok) throw new Error('Missing compressed texture ' + url + ' (' + response.status + ')');
  const buffer = await response.arrayBuffer();
  const {width, height, levels, mips, sliceBytes} = readBc7Layout(buffer, srgb, layerCount, url);
  const texture = device.createTexture({
    label: url, size: [width, height, layerCount], mipLevelCount: levels,
    format: srgb ? 'bc7-rgba-unorm-srgb' : 'bc7-rgba-unorm',
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST
  });
  try {
    for (let layer = 0; layer < layerCount; layer++) {
      const start = 148 + layer * sliceBytes;
      for (const mip of mips) {
        const bytes = new Uint8Array(buffer, start + mip.offset, mip.bytes);
        // Texture copies use the physical, block-rounded extent. writeTexture
        // accepts a block-tight row pitch without a 256-byte staging margin.
        device.queue.writeTexture(
          {texture, mipLevel: mip.level, origin: [0, 0, layer]},
          bytes, {bytesPerRow: mip.bytesPerRow}, [mip.width, mip.height, 1]
        );
      }
    }
  } catch (error) {
    texture.destroy();
    throw error;
  }
  return texture;
}

export function loadStaticMaps(device, fallbackLoader, {compression = true} = {}) {
  const requests = [
    ...['color', 'normal', 'armh'].map(key => ({
      name: 'surfaces-' + key, urls: SURFACES.map(layer => layer[key]), srgb: key === 'color'
    })),
    ...['color', 'normal'].map(key => ({
      name: 'foliage-' + key, urls: ['assets/foliage-' + key + '.png'], srgb: key === 'color'
    }))
  ];
  return Promise.all(requests.map(async ({name, urls, srgb}) => {
    if (compression && device.features.has('texture-compression-bc')) {
      try {
        return await loadBc7(device, 'assets/bc7/' + name + '.dds', srgb, urls.length);
      } catch (error) {
        console.warn('Using image fallback for ' + name, error);
      }
    }
    return fallbackLoader.load(urls, srgb);
  }));
}
