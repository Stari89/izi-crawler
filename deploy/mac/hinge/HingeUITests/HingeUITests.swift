import XCTest

// Sets the hinge and the orientation of a folding simulator (iPhone Duo), each only when it is given:
//   HINGE_ANGLE  0 is closed, pi fully open
//   ORIENTATION  portrait or landscape (landscapeLeft)
// They come from TEST_RUNNER_HINGE_ANGLE and TEST_RUNNER_ORIENTATION on the xcodebuild command; xcodebuild strips
// the TEST_RUNNER_ prefix on the way here. Nothing is read back: the simulator reports the old angle for a moment
// after it is set, and on the open inner display portrait gives the wide picture and landscape the tall one. The
// caller tells by its screenshots (their shape, and the display that is not in use is black).
final class HingeUITests: XCTestCase {
    func testSetHinge() throws {
        let env = ProcessInfo.processInfo.environment
        if let text = env["HINGE_ANGLE"] {
            let angle = try XCTUnwrap(Double(text), "HINGE_ANGLE is not a number")
            let hinge = try XCTUnwrap(XCUIDevice.shared.hinge, "this device has no hinge")
            hinge.angle = angle
        }
        if let orientation = env["ORIENTATION"] {
            XCUIDevice.shared.orientation = orientation == "landscape" ? .landscapeLeft : .portrait
            sleep(2)
        }
    }
}
