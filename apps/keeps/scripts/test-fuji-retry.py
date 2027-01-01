import sys
sys.dont_write_bytecode = True
import unittest
from fuji_retry import model_retry


class RetryTests(unittest.TestCase):
    def test_immediate_stop_results(self):
        for result in (0, 8193, 8194, 12289, 4101):
            self.assertEqual(model_retry([result]), (result, 1, 0))

    def test_success_after_retry(self):
        self.assertEqual(model_retry([4102, 17, 0]), (0, 3, 200))

    def test_final_busy_conversion_and_final_delay(self):
        self.assertEqual(model_retry([4102] * 5), (12289, 5, 500))
        self.assertEqual(model_retry([4102] * 5, busy_to_system=False), (4102, 5, 500))
        self.assertEqual(model_retry([17] * 5), (17, 5, 500))

    def test_callback_exceptions_retain_previous_result(self):
        self.assertEqual(model_retry([None] * 5), (0, 5, 500))
        self.assertEqual(model_retry([17, None, None], max_attempts=3), (17, 3, 300))

    def test_fixture_bounds(self):
        self.assertEqual(model_retry([], max_attempts=0), (0, 0, 0))
        with self.assertRaises(ValueError):
            model_retry([17])
        with self.assertRaises(ValueError):
            model_retry([True])


if __name__ == '__main__':
    unittest.main()
