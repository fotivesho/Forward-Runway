import Foundation
import RunwayKit

/// Each morning's limit, written down once a day so the next day can tell whether you stayed under.
/// A small list kept in the app's settings (not the main store): the last 90 days, oldest first.
enum LimitLogStore {
    static let key = "limitLogs"
    static let keep = 90

    static func decode(_ data: Data) -> [LimitLog] {
        (try? JSONDecoder().decode([LimitLog].self, from: data)) ?? []
    }

    static func encode(_ logs: [LimitLog]) -> Data {
        let trimmed = Array(logs.sorted { $0.date < $1.date }.suffix(keep))
        return (try? JSONEncoder().encode(trimmed)) ?? Data()
    }

    /// Adds these days, keeping any already written down.
    static func merge(_ new: [LimitLog], defaults: UserDefaults = .standard) {
        var logs = decode(defaults.data(forKey: key) ?? Data())
        let have = Set(logs.map(\.date))
        logs += new.filter { !have.contains($0.date) }
        defaults.set(encode(logs), forKey: key)
    }
}
