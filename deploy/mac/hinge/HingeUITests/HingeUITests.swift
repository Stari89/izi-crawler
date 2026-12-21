import XCTest

// Sets the hinge of a folding simulator (iPhone Duo): 0 is closed, pi fully open. The angle comes from
// TEST_RUNNER_HINGE_ANGLE on the xcodebuild command; xcodebuild strips the TEST_RUNNER_ prefix on the way here.
// The angle is not read back: the simulator reports the old value for a moment after it is set. The caller
// tells by its screenshots (the display that is not in use is black).
final class HingeUITests: XCTestCase {
    func testSetHinge() throws {
        let text = ProcessInfo.processInfo.environment["HINGE_ANGLE"] ?? ""
        let angle = try XCTUnwrap(Double(text), "HINGE_ANGLE is not a number")
        let hinge = try XCTUnwrap(XCUIDevice.shared.hinge, "this device has no hinge")
        hinge.angle = angle
    }
}
