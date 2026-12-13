# Changelog

## 0.1.3

- changed versioning

## 0.1.2-dev.f2684f3.20261213200730745779284

- feat: add multi-project testing and gitignore-aware snapshots

  • Run all detected test projects in nested workspace directories
  • Respect .gitignore rules and nested snapshot exclusions
  • Streamline test cancellation and command naming
  • Add automated VS Code Marketplace release publishing
- feat: add legacy command alias and improve changelog generation

  • Add pythonTestFreshness.runTests compatibility command
  • Support changelog generation outside the repository root
  • Export generateChangelog for testing
  • Add temporary-repository coverage for changelog output
- fix: update release workflow permissions and improve changelog generation
- improve test cancellation and release workflows

  - Add status-bar cancellation controls and an in-app Cancel action for running tests
  - Prevent duplicate cancellation requests and improve cancellation status feedback
  - Enable releases from the dev branch
  - Require package version bumps when merging dev into main

## 0.1.2-dev.d5f8e3b.20261207064755416725316

- No commits in this release.

## 0.1.2-dev.698f441.20261212194046968693789

- No commits in this release.

## 0.1.2-dev.3d392c7.20261212205455399027843

- feat: add legacy command alias and improve changelog generation

  • Add pythonTestFreshness.runTests compatibility command
  • Support changelog generation outside the repository root
  • Export generateChangelog for testing
  • Add temporary-repository coverage for changelog output
- fix: update release workflow permissions and improve changelog generation
- improve test cancellation and release workflows

  - Add status-bar cancellation controls and an in-app Cancel action for running tests
  - Prevent duplicate cancellation requests and improve cancellation status feedback
  - Enable releases from the dev branch
  - Require package version bumps when merging dev into main
- fix: update changelog generation to include dev versioning and refactor function parameter
- fix: enhance versioning for dev branch with timestamp and update release conditions
- improve test execution and release automation

  - Add test cancellation while preserving the previous completed result
  - Run JavaScript package test scripts with the detected package manager
  - Support configurable glob exclusions in freshness snapshots
  - Automate changelog generation and main/dev releases
  - Update documentation and add tests for the new behavior

## 0.1.2

- forgot to update versioning o7
- fixed the icon not being in the packed vsix
- fix: updated forgejo release job to run on codeberg-medium

## 0.1.1

- fix: improve cross-language test runner configuration

## 0.1.0

- feat: add Test Freshness extension for tracking test results in VS Code

  - Implemented core functionality to check and display the freshness of test results for Python, JavaScript, Go, and Rust.
  - Created a status bar item to indicate test status and allow users to run tests.
  - Added support for workspace snapshots to compare current workspace state against previous test results.
  - Introduced configuration options for specifying test executables, arguments, and working directories.
  - Developed a file watcher to monitor changes in the workspace and update test freshness accordingly.
  - Included tests for the core functionality, ensuring accurate detection of language profiles and snapshot management.
  - Added README documentation to guide users on installation and usage.
