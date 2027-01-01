#!/usr/bin/env python3
import sys
sys.dont_write_bytecode = True
import unittest
from fuji_search import encode_search, decode_search, decode_date_groups, decode_handles, group_handles
from fuji_search import selected_filter, selected_folders, xapp_format_items
from fuji_search import xapp_date_group_parameters
from fuji_search import firmware_date_group_query_suffix
from fuji_search import firmware_rating_clause
from fuji_search import firmware_folder_byte_sums
from fuji_search import firmware_scan_extension


class SearchTests(unittest.TestCase):
    def test_scan_extension_gate(self):
        for kind, name in enumerate((b'JPG', b'RAF', b'TIF', b'MOV', b'MP4',
                                     b'WAV', b'THM', b'BMP', b'HIF')):
            expected = kind, kind <= 4 or kind == 8
            self.assertEqual(firmware_scan_extension(name), expected)
            self.assertEqual(firmware_scan_extension(name.lower()), expected)
        self.assertEqual(firmware_scan_extension(b'jPg'), (0, True))
        for unknown in (b'JPE', b'HEI', b'XYZ', b'\0\0\0', b'\xffPG'):
            self.assertEqual(firmware_scan_extension(unknown), (9, False))
        for invalid in (b'', b'JP', b'JPEG', 'JPG', None):
            with self.assertRaises(ValueError):
                firmware_scan_extension(invalid)

    def test_folder_byte_sums_are_not_identities(self):
        first = (b'100_FUJI/DSCF0012.JPG'.ljust(21, b'\0'), bytes([1, 2, 3, 4]))
        other = (b'100_FUJI/DSCF0021.JPG'.ljust(21, b'\0'), bytes([4, 3, 2, 1]))
        self.assertNotEqual(first, other)
        self.assertEqual(firmware_folder_byte_sums([first]),
                         firmware_folder_byte_sums([other]))
        self.assertEqual(firmware_folder_byte_sums([first]), (sum(first[0]), 10))
        self.assertEqual(firmware_folder_byte_sums([]), (0, 0))
        self.assertEqual(firmware_folder_byte_sums([first, other]),
                         (2 * sum(first[0]), 20))
        for invalid in [(b'', bytes(4)), (bytes(21), b''), ('x' * 21, bytes(4))]:
            with self.assertRaises(ValueError):
                firmware_folder_byte_sums([invalid])

    def test_firmware_rating_clause(self):
        self.assertEqual(firmware_rating_clause(bytes(6)), '')
        self.assertEqual(firmware_rating_clause(bytes([1, 0, 0, 0, 0, 0])),
                         '(rating IN ( 0))')
        self.assertEqual(firmware_rating_clause(bytes([1, 0, 1, 0, 0, 1])),
                         '(rating IN ( 0, 2, 5))')
        self.assertEqual(firmware_rating_clause(bytes([2, 255, 0, 0, 0, 0])), '')
        for mask in range(64):
            ratings = [i for i in range(6) if mask & (1 << i)]
            expected = ('(rating IN (' + ','.join(f' {i}' for i in ratings) + '))'
                        if ratings else '')
            self.assertEqual(firmware_rating_clause(
                bytes((mask >> i) & 1 for i in range(6))), expected)
        for invalid in (b'', bytes(5), bytes(7), [1] * 6, None):
            with self.assertRaises(ValueError):
                firmware_rating_clause(invalid)

    def test_firmware_date_group_query_range(self):
        base = ' GROUP BY filePath ORDER BY recDate DESC, filePath DESC'
        self.assertEqual(firmware_date_group_query_suffix(7, 2),
                         base + ' LIMIT 2 OFFSET 7')
        self.assertEqual(firmware_date_group_query_suffix(123, 0), base)
        self.assertEqual(firmware_date_group_query_suffix(0xffffffff, 1),
                         base + ' LIMIT 1 OFFSET -1')
        self.assertEqual(firmware_date_group_query_suffix(-0x80000000, 1),
                         base + ' LIMIT 1 OFFSET -2147483648')
        self.assertEqual(firmware_date_group_query_suffix(
            *xapp_date_group_parameters(7, 0)), base + ' LIMIT 30000 OFFSET 7')
        for count in (-1, 30001, True, None):
            with self.assertRaises(ValueError):
                firmware_date_group_query_suffix(0, count)
        for offset in (True, None, 1 << 32, -(1 << 31) - 1):
            with self.assertRaises(ValueError):
                firmware_date_group_query_suffix(offset, 1)

    def test_date_group_parameter_normalization(self):
        for count in (1, 15, 16, 17, 29999, 30000):
            self.assertEqual(xapp_date_group_parameters(7, count), (7, count))
        for count in (0, 30001, 30016, -1, 0xffffffff, -0x80000000):
            self.assertEqual(xapp_date_group_parameters(-1, count), (0xffffffff, 30000))
        # Compare the simpler model with the actual unsigned instruction rule.
        for count in range(30033):
            native = count if ((count - 1) & 0xffffffff) >> 4 < 0x753 else 30000
            self.assertEqual(xapp_date_group_parameters(0, count), (0, native))
        for value in (True, None, 1.5, -(1 << 31) - 1, 1 << 32):
            with self.assertRaises(ValueError):
                xapp_date_group_parameters(0, value)
            with self.assertRaises(ValueError):
                xapp_date_group_parameters(value, 1)

    def test_folder_patterns(self):
        self.assertIsNone(selected_folders([]))
        self.assertEqual(selected_folders(['ABCDE', 'FGHIJ']),
                         (0xd602, '*ABCDE,*FGHIJ'))
        self.assertEqual(selected_folders(['']), (0xd602, '*'))
        self.assertEqual(encode_search([selected_folders(['ABCDE'])]),
                         bytes.fromhex('01000000 15000000 02d6 07 '
                                       '2a00 4100 4200 4300 4400 4500 0000'))
        self.assertEqual(len(selected_folders(['ABCDE'] * 36)[1]), 251)
        for invalid in [['abcdef'], ['a,b'], ['a*b'], ['\0'], ['é'], [None],
                        ['ABCDE'] * 37]:
            with self.assertRaises(ValueError):
                selected_folders(invalid)

    def test_format_ui_order_and_heif_omission(self):
        self.assertEqual(xapp_format_items(31), [(1, False), (16, False),
                                               (8, False), (4, False)])
        self.assertEqual(xapp_format_items(2), [])
        self.assertEqual(xapp_format_items(0), [])
        self.assertEqual(xapp_format_items(0x8001), [(1, False)])
        # Defined wire bit and visible UI option are different claims.
        self.assertEqual(selected_filter(0xd604, ['heif']), (0xd604, 2))

    def test_format_ui_preserves_first_supported_selection(self):
        self.assertEqual(xapp_format_items(9, [(1, True), (1, False),
                                              (16, True), (8, False)]),
                         [(1, True), (8, False)])
        self.assertEqual(xapp_format_items(1, [(1, False), (1, True)]), [(1, False)])
        for invalid in (-1, 65536, True):
            with self.assertRaises(ValueError):
                xapp_format_items(invalid)
        with self.assertRaises(ValueError):
            xapp_format_items(1, [(1, 1)])

    def test_reset_is_zero_count_data_not_absent_data(self):
        # XApp resetSearchModeAll constructs an empty SearchModeAllInfo.
        # Native FTL_PTP_SetSearchModeAll still sends its four-byte count.
        self.assertEqual(encode_search([]), bytes.fromhex('00000000'))
        self.assertEqual(decode_search(bytes.fromhex('00000000')), [])
        with self.assertRaises(ValueError):
            decode_search(b'')

    def test_selection_masks(self):
        self.assertEqual(selected_filter(0xd603, ['0', '5']), (0xd603, 33))
        self.assertEqual(selected_filter(0xd604, ['jpeg', 'raw', 'jpeg']), (0xd604, 17))
        self.assertEqual(selected_filter(0xd605, ['plane']), (0xd605, 32))
        self.assertEqual(selected_filter(0xd605, ['train']), (0xd605, 64))
        self.assertEqual(encode_search([selected_filter(0xd604, ['jpeg', 'raw'])]),
                         bytes.fromhex('01000000 08000000 04d6 1100'))
        for code in (0xd603, 0xd604, 0xd605):
            self.assertIsNone(selected_filter(code, []))

    def test_selection_support(self):
        self.assertEqual(selected_filter(0xd605, ['bird', 'plane'], supported_mask=36),
                         (0xd605, 36))
        for code, names, supported in [(0xd603, ['5'], 31), (0xd604, ['JPEG'], 31),
                                       (0xd600, [], 0), (0xd605, [], True),
                                       (0xd603, [], -1), (0xd603, [], 65536)]:
            with self.assertRaises(ValueError):
                selected_filter(code, names, supported_mask=supported)

    def test_three_read_count_consistency(self):
        groups = [(0, '20260901', 2), (0, '20260831', 1)]
        self.assertEqual(group_handles([8, 3, 19], groups, total_count=3),
                         [('20260901', [8, 3]), ('20260831', [19])])
        for total in (0, 2, 4, -1, 1 << 32, True):
            with self.assertRaises(ValueError):
                group_handles([8, 3, 19], groups, total_count=total)
        with self.assertRaises(ValueError):
            group_handles([8, 3, 19], [(0, '20260901', 2)], total_count=3)
        self.assertEqual(group_handles([], [], total_count=0), [])

    def test_exact_numeric_vector(self):
        self.assertEqual(encode_search([(0xd603, 5), (0xd605, 0x12345678)]),
                         bytes.fromhex('02000000 08000000 03d6 0500 0a000000 05d6 78563412'))

    def test_exact_string_vector(self):
        self.assertEqual(encode_search([(0xd601, 'A')]),
                         bytes.fromhex('01000000 0b000000 01d6 02 4100 0000'))
        self.assertEqual(encode_search([(0xd602, '')]),
                         bytes.fromhex('01000000 07000000 02d6 00'))

    def test_date_and_all_types(self):
        records = [(0xd600, 0), (0xd601, '20260801-********'), (0xd602, '100'),
                   (0xd603, 5), (0xd604, 0x3801), (0xd605, 1)]
        self.assertEqual(decode_search(encode_search(records)), records)
        self.assertEqual(decode_search(encode_search([])), [])

    def test_malformed(self):
        good = encode_search([(0xd603, 1)])
        for packet in [b'', good[:-1], good + b'\0',
                       bytes.fromhex('01000000 ffffffff 03d6'),
                       bytes.fromhex('01000000 07000000 06d6 00')]:
            with self.assertRaises(ValueError):
                decode_search(packet)

    def test_restricted_strings(self):
        for value in ['\0', 'é', 'a' * 255]:
            with self.assertRaises(ValueError):
                encode_search([(0xd601, value)])

    def test_date_group_layout(self):
        # The opaque words are deliberately not treated as record lengths.
        packet = bytes.fromhex('02000000 efbeadde 02 4100 0000 03000000'
                               ' 44332211 00 05000000')
        self.assertEqual(decode_date_groups(packet), [(0xdeadbeef, 'A', 3),
                                                      (0x11223344, '', 5)])
        self.assertEqual(decode_date_groups(bytes(4)), [])
        for invalid in [packet[:-1], packet + b'\0', bytes.fromhex('01000000 00000000 ff')]:
            with self.assertRaises(ValueError):
                decode_date_groups(invalid)

    def test_date_group_all_truncation_points(self):
        packet = bytes.fromhex('01000000 78563412 03 4100 4200 0000 ffffffff')
        self.assertEqual(decode_date_groups(packet), [(0x12345678, 'AB', 0xffffffff)])
        for end in range(len(packet)):
            with self.assertRaises(ValueError):
                decode_date_groups(packet[:end])
        for malformed in (
            bytes.fromhex('ffffffff 00000000 00 00000000'),
            bytes.fromhex('01000000 00000000 01 4100 00000000'),
        ):
            with self.assertRaises(ValueError):
                decode_date_groups(malformed)

    def test_firmware_date_group_record_layout(self):
        # Synthetic vector from the stores at firmware 0x06b2f3a0..0x06b2f498.
        # This is not a camera capture or a test of firmware execution.
        record = bytes.fromhex(
            '1b000000 09 320030003200360030003900300031000000 03000000')
        self.assertEqual(len(record), 27)
        packet = bytes.fromhex('01000000') + record
        self.assertEqual(len(packet), 31)
        self.assertEqual(decode_date_groups(packet), [(27, '20260901', 3)])
        # The local empty-result callback supplies length 27 with count zero.
        # Keep this unresolved callback shape distinct from an accepted wire reply.
        with self.assertRaises(ValueError):
            decode_date_groups(bytes(27))

    def test_date_group_wire_length_not_native_destination_size(self):
        # Do not silently impose the native 19-byte output buffer on a
        # wire-format analysis helper, or truncate long strings as native does.
        date = 'A' * 254
        packet = bytes.fromhex('01000000 00000000 ff')
        packet += date.encode('utf-16le') + bytes(2) + bytes(4)
        self.assertEqual(decode_date_groups(packet), [(0, date, 0)])

    def test_handle_values_are_not_positions(self):
        packet = bytes.fromhex('03000000 07000010 02000010 ff000010')
        handles = decode_handles(packet)
        self.assertEqual(handles, [0x10000007, 0x10000002, 0x100000ff])
        self.assertEqual(group_handles(handles, [(0, '20260801', 2), (0, '20260731', 1)]),
                         [('20260801', handles[:2]), ('20260731', handles[2:])])
        for invalid in [packet[:-1], packet + bytes(4), b'', bytes.fromhex('ffffffff')]:
            with self.assertRaises(ValueError):
                decode_handles(invalid)
        with self.assertRaises(ValueError):
            group_handles(handles, [(0, '20260801', 2)])
        with self.assertRaises(ValueError):
            group_handles(handles, [(0, '', -1), (0, '', 4)])


if __name__ == '__main__':
    unittest.main()
