#!/usr/bin/env python3
import unittest
from fuji_thumbnail_queue import choose_thumbnail, thumbnail_result_action
from fuji_retry import model_retry


class QueueTests(unittest.TestCase):
    def test_thumbnail_retry_options_preserve_busy(self):
        result, calls, delay = model_retry([4102] * 5, busy_to_system=False)
        self.assertEqual((result, calls, delay), (4102, 5, 500))
        # If the read method returns this result unchanged, the outer worker
        # requeues it. This does not model intervening decoding/error handling.
        self.assertEqual(thumbnail_result_action(result), 'requeue-main')
        converted, _, _ = model_retry([4102] * 5)
        self.assertEqual(thumbnail_result_action(converted), 'stop')

    def test_outer_result_is_not_success_classification(self):
        for result in (8193, 8194, 12289):
            self.assertEqual(thumbnail_result_action(result), 'stop')
        self.assertEqual(thumbnail_result_action(4102), 'requeue-main')
        for result in (0, 4101, -2, -1, 12345):
            self.assertEqual(thumbnail_result_action(result), 'continue')
        with self.assertRaises(ValueError):
            thumbnail_result_action(True)

    def test_busy_prefetch_can_gain_main_queue_priority(self):
        item = (20, 50)
        self.assertEqual(choose_thumbnail([], [item]), ('prefetch', 0, item))
        self.assertEqual(thumbnail_result_action(4102), 'requeue-main')
        # Model the observed requeue destination after removing the old item.
        self.assertEqual(choose_thumbnail([item], [(30, 0)], 30),
                         ('request', 0, item))

    def test_main_queue_precedes_current_prefetch(self):
        self.assertEqual(choose_thumbnail([(10, 90)], [(20, 0)], 20),
                         ('request', 0, (10, 90)))

    def test_current_then_index_with_stable_ties(self):
        items = [(10, 9), (20, 2), (30, 2)]
        self.assertEqual(choose_thumbnail(items, [], 10), ('request', 0, (10, 9)))
        self.assertEqual(choose_thumbnail(items, []), ('request', 1, (20, 2)))
        self.assertEqual(choose_thumbnail([], items), ('prefetch', 1, (20, 2)))
        self.assertEqual(choose_thumbnail([(10, 9), (10, 1)], [], 10),
                         ('request', 0, (10, 9)))

    def test_empty_and_java_subtraction(self):
        self.assertIsNone(choose_thumbnail([], []))
        self.assertEqual(choose_thumbnail([(1, 2147483647), (2, -1)], []),
                         ('request', 0, (1, 2147483647)))
        for bad in (True, 1 << 31, -(1 << 31) - 1):
            with self.assertRaises(ValueError):
                choose_thumbnail([(1, bad)], [])


if __name__ == '__main__':
    unittest.main()
