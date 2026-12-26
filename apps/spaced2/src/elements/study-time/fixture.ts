import { studyDayKey, addStudyDays, studyDayDate } from "@/lib/study-day";
import { summarizeReviews } from "@/lib/db/review-stats";

// An illustrative study year. Keep the same active minutes across both variants.
export function sampleYear(today = studyDayKey(Date.now())) {
  const times = [18, 22, 12, 34, 9, 24, 15];
  const logs = [];
  for (let back = 399; back >= 0; back--) {
    const minutes =
      back < 7
        ? times[6 - back]
        : back % 8 === 0
          ? 0
          : 5 +
            Math.floor(25 * Math.abs(Math.sin(back * 43.3)) * (0.67 + 0.33 * Math.cos(back / 19)));
    const day = studyDayDate(addStudyDays(today, -back));
    for (let i = 0; i < minutes * 3; i++) {
      const review = new Date(day);
      review.setHours([8, 13, 20, 21, 8, 20, 18][(back + Math.floor(i / 18)) % 7], i % 18, 0, 0);
      const state =
        i % 7 === 0 ? "New" : i % 5 === 0 ? "Learning" : i % 11 === 0 ? "Relearning" : "Review";
      logs.push({
        review,
        state,
        grade: i % 9 === 0 ? "Again" : i % 5 === 0 ? "Hard" : "Good",
        duration: 20000,
      } as const);
    }
  }
  return summarizeReviews(logs);
}
