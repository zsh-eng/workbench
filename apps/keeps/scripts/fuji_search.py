"""Offline reference for XApp's 0x9051/0x9052 search records.

No PTP transport. Restricted to the six property types in the native reply
parser and ASCII strings supported by its byte-widening conversion.
"""
import struct

KINDS = {0xd600: 'u16', 0xd601: 'str', 0xd602: 'str',
         0xd603: 'u16', 0xd604: 'u16', 0xd605: 'u32'}

FILTER_BITS = {
    0xd603: {str(stars): 1 << stars for stars in range(6)},
    0xd604: {'jpeg': 1, 'heif': 2, 'mov': 4, 'mp4': 8, 'raw': 16},
    0xd605: {'people': 1, 'dog': 2, 'bird': 4, 'car': 8,
             'bike': 16, 'plane': 32, 'train': 64},
}


def xapp_date_group_parameters(offset, count):
    """Model the SDK's 0x9053 arguments, not camera pagination semantics.

    Java int values become uint32 words. SDK 0x6633c..0x66358 retains
    counts 1..30000 and substitutes 30000 for all others. Direct PTP
    callers do not pass through this normalization.
    """
    for value in (offset, count):
        if type(value) is not int or not -(1 << 31) <= value < (1 << 32):
            raise ValueError('Argument must fit signed int32 or unsigned uint32')
    offset, count = offset & 0xffffffff, count & 0xffffffff
    return offset, count if 1 <= count <= 30000 else 30000


def firmware_date_group_query_suffix(offset, count):
    """Model the inspected 0x9053 backend's SQL suffix, not its full query.

    Scope: admitted wire counts 0..30000 and the backend that selects
    GROUP BY filePath, recDate/filePath descending. This does not execute
    firmware or SQL, validate the current camera mode, or create a snapshot.
    The %d offset is rendered as signed int32. Zero count omits both range
    terms. See findings section 340 for instruction and string addresses.
    """
    if type(offset) is not int or not -(1 << 31) <= offset < (1 << 32):
        raise ValueError('Offset must fit signed int32 or unsigned uint32')
    if type(count) is not int or not 0 <= count <= 30000:
        raise ValueError('Count must pass the camera gate: 0..30000')
    suffix = ' GROUP BY filePath ORDER BY recDate DESC, filePath DESC'
    if count:
        offset &= 0xffffffff
        signed_offset = offset if offset < (1 << 31) else offset - (1 << 32)
        suffix += f' LIMIT {count} OFFSET {signed_offset}'
    return suffix


def firmware_rating_clause(flags):
    """Model query bytes +0x0c..+0x11, not the D603 wire value directly.

    Only byte value 1 selects a rating. An empty selection omits this
    predicate; it does not mean rating zero or an empty result. The caller
    must join nonempty predicates with AND. Findings section 341.
    """
    if not isinstance(flags, bytes) or len(flags) != 6:
        raise ValueError('Rating flags must be exactly six bytes')
    ratings = [i for i, flag in enumerate(flags) if flag == 1]
    if not ratings:
        return ''
    return '(rating IN (' + ','.join(f' {i}' for i in ratings) + '))'


def firmware_folder_byte_sums(records):
    """Model sums after filesystem-entry admission, not the admission checks.

    Each record is (21-byte padded path, four raw update-time bytes).
    Both accumulators wrap at uint32. These weak sums are not identities
    or content hashes. See firmware 0x06aa2e6c..0x06aa2eb4, findings 343.
    """
    path_sum = time_sum = 0
    for path, update_bytes in records:
        if not isinstance(path, bytes) or len(path) != 21:
            raise ValueError('Path must be the 21-byte firmware field')
        if not isinstance(update_bytes, bytes) or len(update_bytes) != 4:
            raise ValueError('Update time must be four raw bytes')
        path_sum = (path_sum + sum(path)) & 0xffffffff
        time_sum = (time_sum + sum(update_bytes)) & 0xffffffff
    return path_sum, time_sum


def firmware_scan_extension(extension_bytes):
    """Classify the three bytes copied after the firmware's dot lookup.

    Returns (internal_type, scan_admitted). This is not a filename parser
    or transfer capability test. Dot selection and path checks are outside
    this helper; exactly three bytes are supplied by its caller. Findings 345.
    """
    if not isinstance(extension_bytes, bytes) or len(extension_bytes) != 3:
        raise ValueError('Extension field must be exactly three bytes')
    normalized = bytes(c - 32 if 97 <= c <= 122 else c for c in extension_bytes)
    names = (b'JPG', b'RAF', b'TIF', b'MOV', b'MP4', b'WAV', b'THM', b'BMP', b'HIF')
    kind = names.index(normalized) if normalized in names else 9
    return kind, kind <= 4 or kind == 8


def selected_folders(suffixes):
    """Encode selected folder UI suffixes as D602, or omit an empty list.

    Callers supply the already reduced folder choices, not full paths.
    Restricted to ASCII suffixes of at most five characters without pattern
    delimiters. This validation is reference policy; XApp's builder does
    not perform this validation. Empty suffix produces '*', as in XApp.
    """
    patterns = []
    for suffix in suffixes:
        if not isinstance(suffix, str) or len(suffix) > 5:
            raise ValueError('Invalid folder suffix')
        suffix.encode('ascii')
        if any(char in suffix for char in ('\0', ',', '*')):
            raise ValueError('Folder suffix contains a delimiter')
        patterns.append('*' + suffix)
    if not patterns:
        return None
    record = (0xd602, ','.join(patterns))
    encode_search([record])  # Enforce the native counted-string limit.
    return record


def xapp_format_items(supported_mask, previous=()):
    """Model XApp 2.7.6 createFormatFilterSection, not all camera formats.

    Return (bit, selected) pairs in UI order. Previous pairs preserve the
    first matching item's Boolean. HEIF and unknown bits are not UI items.
    Input validation is reference API policy, not camera error behavior.
    """
    if type(supported_mask) is not int or not 0 <= supported_mask < 1 << 16:
        raise ValueError('Invalid format support mask')
    previous = list(previous)
    for bit, selected in previous:
        if type(bit) is not int or type(selected) is not bool:
            raise ValueError('Invalid previous format item')
    items = []
    for bit in (1, 16, 8, 4):
        if supported_mask & bit == bit:
            selected = next((value for old_bit, value in previous if old_bit == bit), False)
            items.append((bit, selected))
    return items


def selected_filter(code, names, *, supported_mask=None):
    """Build one numeric filter record, or None when nothing is selected.

    Names are exact keys in FILTER_BITS; ratings use strings '0' to '5'.
    This encodes named selection bits, not XApp UI availability or camera
    support. In particular, HEIF is defined but omitted by its format UI.
    An optional descriptor
    mask restricts selections. Unknown names and unsupported bits are errors
    in this reference helper, not claims about camera error responses.
    """
    if code not in FILTER_BITS:
        raise ValueError('Not a numeric selection filter')
    if supported_mask is not None:
        width = 32 if code == 0xd605 else 16
        if type(supported_mask) is not int or not 0 <= supported_mask < 1 << width:
            raise ValueError('Invalid support mask')
    mask = 0
    for name in names:
        if name not in FILTER_BITS[code]:
            raise ValueError('Unknown filter selection')
        bit = FILTER_BITS[code][name]
        if supported_mask is not None and supported_mask & bit != bit:
            raise ValueError('Unsupported filter selection')
        mask |= bit
    return (code, mask) if mask else None


def encode_search(records):
    encoded = []
    for code, value in records:
        kind = KINDS.get(code)
        if kind is None:
            raise ValueError('Unknown search property')
        if kind == 'str':
            raw = value.encode('ascii')
            if b'\0' in raw or len(raw) > 254:
                raise ValueError('Invalid search string')
            body = (bytes([len(raw) + 1]) + value.encode('utf-16le') + b'\0\0') if raw else b'\0'
        else:
            body = struct.pack('<H' if kind == 'u16' else '<I', value)
        encoded.append(struct.pack('<IH', len(body) + 6, code) + body)
    packet = struct.pack('<I', len(encoded)) + b''.join(encoded)
    if len(packet) > 4096:
        raise ValueError('Search packet exceeds native 4096-byte buffer')
    return packet


def decode_search(packet):
    if len(packet) < 4:
        raise ValueError('Missing search count')
    count, = struct.unpack_from('<I', packet)
    offset = 4
    records = []
    for _ in range(count):
        if offset + 6 > len(packet):
            raise ValueError('Truncated search record')
        size, code = struct.unpack_from('<IH', packet, offset)
        if size < 7 or size > len(packet) - offset:
            raise ValueError('Invalid search record length')
        body = packet[offset + 6:offset + size]
        kind = KINDS.get(code)
        if kind is None:
            raise ValueError('Unknown search property')
        if kind == 'str':
            chars = body[0]
            if len(body) != 1 + 2 * chars:
                raise ValueError('Invalid search string length')
            if chars:
                if body[-2:] != b'\0\0':
                    raise ValueError('Missing search string terminator')
                value = body[1:-2].decode('utf-16le')
                value.encode('ascii')
            else:
                value = ''
        else:
            if len(body) != (2 if kind == 'u16' else 4):
                raise ValueError('Invalid numeric search length')
            value, = struct.unpack('<H' if kind == 'u16' else '<I', body)
        records.append((code, value))
        offset += size
    if offset != len(packet):
        raise ValueError('Undeclared search tail')
    return records


def decode_date_groups(packet):
    """Parse the native 0x9053 layout, preserving its skipped record word.

The inspected firmware backend writes 27 into that word for a 27-byte
YYYYMMDD record (findings section 339). The native parser skips it; retain
other values for analysis rather than imposing that backend's fixed layout.
Return (opaque_word, date_text, number_of_images) tuples. No handle inference.
This is a bounded wire decoder, not a model of the native 19-byte date
destination. Long valid strings remain available for analysis.
"""
    if len(packet) < 4:
        raise ValueError('Missing date-group count')
    count, = struct.unpack_from('<I', packet)
    # Every record needs an opaque word, a string-count byte, and an image
    # count, even when the date is empty. Reject impossible counts up front.
    if count > (len(packet) - 4) // 9:
        raise ValueError('Date-group count exceeds available records')
    offset = 4
    groups = []
    for _ in range(count):
        if offset + 5 > len(packet):
            raise ValueError('Truncated date-group header')
        opaque, = struct.unpack_from('<I', packet, offset)
        chars = packet[offset + 4]
        start = offset + 5
        end = start + chars * 2
        if end + 4 > len(packet):
            raise ValueError('Truncated date-group value')
        if chars:
            if packet[end - 2:end] != b'\0\0':
                raise ValueError('Missing date-group terminator')
            date = packet[start:end - 2].decode('utf-16le')
            date.encode('ascii')
        else:
            date = ''
        number, = struct.unpack_from('<I', packet, end)
        groups.append((opaque, date, number))
        offset = end + 4
    if offset != len(packet):
        raise ValueError('Undeclared date-group tail')
    return groups


def decode_handles(packet):
    """Decode D621's uint32 count followed by uint32 LE camera handles."""
    if len(packet) < 4:
        raise ValueError('Missing handle count')
    count, = struct.unpack_from('<I', packet)
    if count != (len(packet) - 4) // 4 or (len(packet) - 4) % 4:
        raise ValueError('Handle count/length mismatch')
    return [value for value, in struct.iter_unpack('<I', packet[4:])]


def group_handles(handles, groups, total_count=None):
    """Partition one handle snapshot using one matching date-group snapshot.

This cannot prove the snapshots belong to the same search/session. The caller
must ensure that no filter or storage change occurred between the two reads.
Optional total_count checks the third, separately read count. Equality does
not establish snapshot identity or protect against equal-count card swaps.
"""
    if total_count is not None:
        if type(total_count) is not int or not 0 <= total_count <= 0xffffffff:
            raise ValueError('Total count must fit uint32')
        if total_count != len(handles):
            raise ValueError('Total and handle counts disagree')
    if any(number < 0 for _, _, number in groups):
        raise ValueError('Negative group count')
    if sum(number for _, _, number in groups) != len(handles):
        raise ValueError('Date-group and handle counts disagree')
    offset = 0
    result = []
    for _, date, number in groups:
        result.append((date, handles[offset:offset + number]))
        offset += number
    return result
