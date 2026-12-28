# Loaded only by the temporary simulator Podfile. CocoaPods already ships
# Xcodeproj. Keep the UI runner and its fixture out of device archives.
post_integrate do
  project = Xcodeproj::Project.open(File.join(__dir__, 'SET.xcodeproj'))
  source = project.new_target(:application, 'ShareSource', :ios, '16.4')
  source.add_file_references([project.main_group.new_file('ShareSource.swift')])
  # The preview drives Expo Go by bundle ID. Give its UI runner a small
  # launch target so testing the preview never rebuilds the native app.
  app = expo_only ? source : project.targets.find { |target| target.name == 'SET' }
  tests = project.new_target(:ui_test_bundle, 'SETUITests', :ios, '16.4')
  tests.add_dependency(app)
  tests.add_dependency(source) unless expo_only
  tests.add_file_references([project.main_group.new_file('ReleaseUITests.swift')])
  [source, tests].each do |target|
    target.build_configurations.each do |config|
      config.build_settings.update(
        'PRODUCT_NAME' => '$(TARGET_NAME)',
        'PRODUCT_BUNDLE_IDENTIFIER' => "org.setknowledge.#{target.name}",
        'SWIFT_VERSION' => '5.0',
        'TARGETED_DEVICE_FAMILY' => '1,2',
        'GENERATE_INFOPLIST_FILE' => 'YES'
      )
      config.build_settings['TEST_TARGET_NAME'] = app.name if target == tests
      config.build_settings['INFOPLIST_KEY_UIApplicationSceneManifest_Generation'] = 'YES' if target == source
    end
  end
  project.save
  scheme = Xcodeproj::XCScheme.new
  scheme.configure_with_targets(app, tests, launch_target: true)
  scheme.test_action.build_configuration = 'Release'
  scheme.save_as(project.path, tests.name)
end
