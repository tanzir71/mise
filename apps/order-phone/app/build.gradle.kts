plugins { id("com.android.application") }

android {
  namespace = "app.mise.orderphone"
  compileSdk = 36
  defaultConfig {
    applicationId = "app.mise.orderphone"
    minSdk = 26
    targetSdk = 36
    versionCode = 6
    versionName = "0.5.0-preview.8"
    testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
  }
  // An intentionally public development key is shared for sideloaded updates.
  signingConfigs.getByName("debug") {
    storeFile = rootProject.file("debug.keystore")
    storePassword = "android"
    keyAlias = "androiddebugkey"
    keyPassword = "android"
  }
  buildFeatures { buildConfig = true }
  compileOptions {
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
  }
}
androidComponents {
  beforeVariants(selector().withBuildType("release")) { it.enable = false }
}

// The phone contract tests run the current Node receiver and SQL migrations.
// Gradle cannot infer those external dependencies from the Kotlin sources.
tasks.withType<Test>().configureEach {
  outputs.upToDateWhen { false }
}

dependencies {
  implementation("androidx.activity:activity-ktx:1.11.0")
  implementation("androidx.camera:camera-camera2:1.5.3")
  implementation("androidx.camera:camera-lifecycle:1.5.3")
  implementation("androidx.camera:camera-view:1.5.3")
  implementation("com.google.zxing:core:3.5.3")
  testImplementation("junit:junit:4.13.2")
  testImplementation("org.json:json:20240303")
  androidTestImplementation("androidx.test:runner:1.7.0")
  androidTestImplementation("androidx.test.ext:junit:1.3.0")
}
