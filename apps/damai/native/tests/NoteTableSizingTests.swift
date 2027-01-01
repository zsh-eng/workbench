import Foundation

@main
enum NoteTableSizingTests {
    static func main() {
        quantities()
        measurements()
        resizing()
        print("Native table sizing passed numeric groups, heading balance, sampling and 2,000 seeded resizes")
    }

    // Same quantity fixtures as apps/papers/tests/tables.test.ts.
    private static func quantities() {
        for text in ["1.0 ms", "−12.9%", "−1.4e−9", "75 MiB/s", "12 ± 0.3 μs",
                     "+1,152 / -31", "$4,900", "±1.4", "1–2", "≥ 24 tokens/s"] {
            precondition(NoteTableSizing.isQuantity(text), text)
        }
        for text in ["", "Item 19", "Stage-2", "12 trials completed", "p99", "2 / A", "1.2.3-alpha",
                     "1.2.3", String(repeating: "7", count: 61)] {
            precondition(!NoteTableSizing.isQuantity(text), text)
        }
    }

    private static func measurements() {
        let rows = [
            ["Service", "p50", "p99", "Uncached origin requests per month"],
            ["Relay", "1 ms", "19 ms", "1,200"],
            ["Worker", "—", "83.1 ms", "920"],
        ]
        let columns = NoteTableSizing.columns(rows: rows, em: 10) { row, col in
            CGFloat(rows[row][col].count) * 5
        }
        precondition(columns.map(\.numeric) == [false, true, true, true])
        precondition(columns[1].ideal == 35 && columns[2].ideal == 35)
        precondition(columns[3].ideal >= 75 && columns[3].ideal < 160)

        // Include the last record even when sampling, but don't let a
        // single long prose outlier consume the available space.
        var large = Array(repeating: ["5 ms"], count: 5001)
        large[0] = ["Time"]
        large[5000] = [String(repeating: "measurement unavailable ", count: 50)]
        var measured = Set<Int>()
        let sample = NoteTableSizing.columns(rows: large, em: 10) { row, col in
            precondition(measured.insert(row).inserted)
            return CGFloat(large[row][col].count) * 5
        }
        precondition(measured.count == 33 && measured.isSuperset(of: [0, 1, 5000]))
        precondition(!sample[0].numeric && sample[0].ideal == 40)

        let sparse = [["A", "B"], ["N/a", "1"], ["", "1,000,000,000.35 ms"]]
        let pair = NoteTableSizing.columns(rows: sparse, em: 10) { row, col in
            CGFloat(sparse[row][col].count) * 8
        }
        precondition(!pair[0].numeric && pair[0].ideal == 20)
        precondition(pair[1].numeric && pair[1].minimum == CGFloat(sparse[2][1].count) * 8)
        let header = NoteTableSizing.columns(rows: [["City"]], em: 10) { _, _ in 30 }
        precondition(header.count == 1 && !header[0].numeric && header[0].ideal == 30)
    }

    private static func resizing() {
        let fit = NoteTableSizing.fit
        precondition(fit([], [], 320).isEmpty)
        precondition(fit([48, 80], [48, 64], 500) == [48, 80])
        precondition(fit([140, 300], [100, 180], 250) == [100, 180])
        precondition(fit([140, 40, 300], [100, 40, 180], 400) == [120, 40, 240])
        precondition(fit([45, 45], [45, 45], 0) == [45, 45])

        var state: UInt64 = 0xDADA_0022
        func random(_ bound: Int) -> Int {
            state = state &* 6364136223846793005 &+ 1442695040888963407
            return Int(state >> 32) % bound
        }
        for _ in 0..<2000 {
            let minimum = (0...random(31)).map { _ in CGFloat(random(700)) / 8 }
            let ideal = minimum.map { $0 + CGFloat(random(2400)) / 8 }
            let width = CGFloat(random(16000)) / 4
            let widths = fit(ideal, minimum, width)
            let wider = fit(ideal, minimum, width + 1)
            let target = min(ideal.reduce(0, +), max(width, minimum.reduce(0, +)))
            precondition(widths.count == minimum.count)
            precondition(abs(widths.reduce(0, +) - target) < 0.00001)
            for i in widths.indices {
                precondition(widths[i] >= minimum[i] && widths[i] <= ideal[i])
                precondition(wider[i] >= widths[i])
            }
        }
    }
}
