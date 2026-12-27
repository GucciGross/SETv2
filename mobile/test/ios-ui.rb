# Loaded only by the temporary simulator Podfile. CocoaPods already ships
# Xcodeproj. Keep the UI runner and its fixture out of device archives.
post_integrate do
  project = Xcodeproj::Project.open(File.join(__dir__, 'SET.xcodeproj'))
  app = project.targets.find { |target| target.name == 'SET' }
  tests = project.new_target(:ui_test_bundle, 'SETUITests', :ios, '16.4')
  tests.add_dependency(app)
  tests.add_file_references([project.main_group.new_file('ReleaseUITests.swift')])
  tests.build_configurations.each do |config|
    config.build_settings.update(
      'TEST_TARGET_NAME' => app.name,
      'PRODUCT_BUNDLE_IDENTIFIER' => 'org.setknowledge.mobile.UITests',
      'SWIFT_VERSION' => '5.0',
      'TARGETED_DEVICE_FAMILY' => '1,2',
      'GENERATE_INFOPLIST_FILE' => 'YES',
      'INFOPLIST_FILE' => 'UITestInfo.plist'
    )
  end
  project.save
  scheme = Xcodeproj::XCScheme.new
  scheme.configure_with_targets(app, tests, launch_target: true)
  scheme.test_action.build_configuration = 'Release'
  scheme.save_as(project.path, tests.name)
end
