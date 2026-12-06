import Foundation
import RunwayKit

/// What you've said about insights (hidden ones, useful or not), kept on the phone in UserDefaults.
/// The web keeps the same thing as corrections; it's small, so it stays out of the database.
enum NoticedStore {
    static let key = "noticedMemory"

    static func decode(_ data: Data) -> Noticed.Memory {
        (try? JSONDecoder().decode(Noticed.Memory.self, from: data)) ?? Noticed.Memory()
    }

    static func encode(_ memory: Noticed.Memory) -> Data {
        (try? JSONEncoder().encode(memory)) ?? Data()
    }
}
