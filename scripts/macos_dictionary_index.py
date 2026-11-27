"""Read the installed dictionary3 keyword heap without macOS private APIs."""
import struct
import zlib


def body_block_offsets(path):
    """Map exported block ordinals to the relative block IDs used by KeyText."""
    with path.open('rb') as stream:
        header = stream.read(0x60)
        if len(header) != 0x60:
            raise ValueError('Truncated dictionary body header')
        end = 0x40 + struct.unpack_from('<I', header, 0x40)[0]
        count = struct.unpack_from('<I', header, 0x54)[0]
        if not count or not 0x60 < end <= path.stat().st_size:
            raise ValueError('Invalid dictionary body bounds')
        offsets = {}
        for block in range(count):
            position = stream.tell()
            raw = stream.read(4)
            if len(raw) != 4:
                raise ValueError('Truncated dictionary body frame')
            size = struct.unpack('<I', raw)[0]
            if not 8 < size <= 64 * 1024 * 1024 or position + 4 + size > end:
                raise ValueError('Invalid dictionary body frame')
            offsets[block] = position - 0x40
            stream.seek(size, 1)
        if stream.tell() != end:
            raise ValueError('Dictionary body frame count mismatch')
        return offsets


def keyword_records(path, index):
    """Yield bounded records, including display fields and subentry anchors.

    Heap type 3 stores fixed-size zlib pages. Each decoded page holds groups:
    uint32 group bytes, uint32 record count, then uint16-sized records.
    Body IDs precede the fixed fields and length-prefixed UTF-16LE strings.
    """
    fields = index.get('IDXIndexDataFields', {})
    variable = fields.get('IDXVariableDataFields', [])
    names = [field.get('IDXDataFieldName') for field in variable]
    supported = ['DCSKeyword', 'DCSHeadword', 'DCSEntryTitle', 'DCSAnchor', 'DCSYomiWord']
    if (index.get('TrieAuxiliaryDataOptions', {}).get('HeapDataCompressionType') != 3
            or index.get('IDXIndexDataSizeLength') != 2 or index.get('IDXIndexBigEndian') is not False
            or fields.get('IDXFixedDataFields') != [{'IDXDataFieldName': 'DCSPrivateFlag', 'IDXDataSize': 2}]
            or fields.get('IDXExternalDataFields') != [{'IDXDataFieldName': 'DCSExternalBodyID', 'IDXDataSize': 8, 'IDXIndexName': 'DCSBodyDataIndex'}]
            or names not in (supported, supported + ['DCSSortKey'])
            or any(field.get('IDXDataSizeLength') != 2 for field in variable)):
        raise ValueError('Unsupported dictionary keyword index layout')
    with path.open('rb') as stream:
        header = stream.read(0x48)
        if len(header) != 0x48:
            raise ValueError('Truncated keyword heap header')
        total, page_size = struct.unpack_from('<II', header, 0x40)
        file_size = path.stat().st_size
        if (total + 0x40 != file_size or not 16 <= page_size <= 1024 * 1024
                or file_size <= 0x48 or (file_size - 0x48) % page_size):
            raise ValueError('Invalid keyword heap bounds')
        for page in range((file_size - 0x48) // page_size):
            frame = stream.read(page_size)
            if len(frame) != page_size:
                raise ValueError('Truncated keyword page')
            encoded, decoded = struct.unpack_from('<II', frame)
            if not 4 < encoded <= page_size - 4 or not 0 < decoded <= 64 * 1024 * 1024:
                raise ValueError('Invalid keyword page lengths')
            inflater = zlib.decompressobj()
            try:
                data = inflater.decompress(frame[8:4 + encoded], decoded + 1)
            except zlib.error as error:
                raise ValueError('Corrupt compressed keyword page') from error
            if not inflater.eof or inflater.unused_data or inflater.unconsumed_tail or len(data) != decoded:
                raise ValueError('Invalid keyword page compression')
            group = 0
            while group < len(data):
                if group + 8 > len(data):
                    raise ValueError('Truncated keyword group')
                length, count = struct.unpack_from('<II', data, group)
                end = group + 4 + length
                offset = group + 8
                if not count or end > len(data) or length < 4 + count * (12 + 2 * len(names)):
                    raise ValueError('Invalid keyword group bounds')
                for _ in range(count):
                    if offset + 2 > end:
                        raise ValueError('Truncated keyword record')
                    length = struct.unpack_from('<H', data, offset)[0]
                    start = offset + 2
                    record_end = start + length
                    if length < 10 + 2 * len(names) or record_end > end:
                        raise ValueError('Invalid keyword record bounds')
                    body_offset, body_block, flags = struct.unpack_from('<IIH', data, start)
                    record = {'body_block': body_block, 'body_offset': body_offset, 'flags': flags,
                              'page': page, 'offset': offset}
                    offset = start + 10
                    for name in names:
                        if offset + 2 > record_end:
                            raise ValueError('Truncated keyword field')
                        size = struct.unpack_from('<H', data, offset)[0]
                        offset += 2
                        if size % 2 or offset + size > record_end:
                            raise ValueError('Invalid keyword string bounds')
                        record[name] = data[offset:offset + size].decode('utf-16le', errors='strict')
                        offset += size
                    if offset != record_end or not record['DCSKeyword']:
                        raise ValueError('Invalid keyword record content')
                    yield record
                if offset != end:
                    raise ValueError('Keyword group record count mismatch')
                group = end
