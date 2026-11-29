import unittest
from pipeline.align import align_scores, proposals

class AlignmentTest(unittest.TestCase):
    def test_shift_and_missing_row(self):
        artifact = {"english_rows": [10, 11, 12], "japanese_rows": [10, 11, 12, 13],
                    "scores": [[0.1, 0.95, 0.2, 0.1],
                               [0.2, 0.1, 0.94, 0.1],
                               [0.1, 0.1, 0.2, 0.96]]}
        result = proposals(artifact)
        self.assertEqual([m["row_offset"] for m in result["matches"]], [1, 1, 1])
        self.assertEqual(result["unmatched_japanese_rows"], [10])
        self.assertEqual(result["status"], "review_required")

    def test_low_scores_remain_unmatched(self):
        self.assertEqual(align_scores([[0.2, 0.6], [0.3, 0.1]]), [])

    def test_alignment_is_monotonic_and_deterministic(self):
        scores = [[0.75, 0.9], [0.9, 0.75]]
        result = align_scores(scores)
        self.assertEqual(result, align_scores(scores))
        self.assertTrue(all(a[0] < b[0] and a[1] < b[1] for a,b in zip(result, result[1:])))

    def test_invalid_scores_and_dimensions(self):
        with self.assertRaises(ValueError):
            align_scores([[float("nan")]])
        with self.assertRaises(ValueError):
            align_scores([[0.8], [0.8, 0.7]])
        with self.assertRaises(ValueError):
            proposals({"english_rows": [2, 1], "japanese_rows": [1], "scores": [[0.9],[0.9]]})

if __name__ == "__main__":
    unittest.main()
