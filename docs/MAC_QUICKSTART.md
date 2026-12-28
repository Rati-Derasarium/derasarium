# Derasarium on a Mac

## Check the Mac first

Double-click `Check-Derasarium-Mac.command` in Finder. In the extracted source folder it lives in `packages/mobile`. This checker also runs by itself. It works offline with the tools already on the Mac and makes no installation or configuration changes.

If Finder cannot open the file, open Terminal, type `bash` followed by a space, drag `Check-Derasarium-Mac.command` into the Terminal window and press Return. Copy the lines between the report markers, including the Mac model identifier. Those lines contain tool versions and hardware compatibility information and omit user names, serial numbers and paths.

The same checks apply to Intel and Apple silicon. The build needs a working full installation of Xcode 26 or later, access to its iOS Simulator SDK, Node.js 22.12.0 or later and npm `>=11.21.1 <12`. This project recommends Node.js 24 with npm 11.21.1. Look up which Xcode releases work with your Mac and macOS before downloading. [Apple’s Xcode requirements](https://developer.apple.com/xcode/system-requirements/)

An available iOS 15.4 or newer Simulator runtime is checked separately. It lets you run the preview. Xcode lists available downloads under its Settings for Components or Platforms. If Xcode needs first-launch setup, open it and complete the prompts, then check again. The free-space figure is for the drive storing the checker. Allow about 20 GiB of working room and check Apple’s download and install sizes if you still need Xcode or a runtime.

If this Mac cannot run a supported Xcode, open the staging player in Safari on the iPhone and use **Share → Add to Home Screen**. Open it once while online and wait for **Offline ready** to prepare offline practice. [Derasarium web player](https://staging.derasarium.com/mobile/play)

## Build the iOS Simulator preview

1. Extract the full source ZIP and leave `Build-Derasarium-iOS.command` and the checker in `packages/mobile`.
2. With the tools above ready, open Terminal in the extracted folder containing `package.json` and `package-lock.json`. Run `npm ci` there once to install the project dependencies. This step may require internet access.
3. Double-click `Build-Derasarium-iOS.command` or open it using the `bash` and drag method above. Type `y` when ready to build. The launcher calls `npm run mobile:ios:preview` from the source root. Xcode can fetch Swift packages the first time you build.
4. After the command succeeds, find the `Derasarium-*-staging-simulator.zip` named in the build output under `packages/mobile/out`. Unzip it and drag `App.app` into a running iPhone Simulator on the same Mac.

This local, unsigned build runs in Simulator and requires no Apple Developer Program fee.
