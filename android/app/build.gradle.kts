import java.util.Properties

plugins {
    id("com.android.application")
}

// Les fichiers de l'application web (../../static) sont copiés dans l'APK :
// une seule source de données pour l'exécutable PC et pour Android.
val webSource = rootProject.file("../static")
val webAssets = layout.buildDirectory.dir("generated/web-assets")

val copyWeb by tasks.registering(Sync::class) {
    from(webSource)
    into(webAssets.map { it.dir("www") })
}

// Signature : cherche la clé dans « cle-signature-android » (à côté du dossier source)
// ou dans android/signature ; à défaut, l'APK est signée avec la clé de debug.
val keyDir = listOf(rootProject.file("../../cle-signature-android"), rootProject.file("signature"))
    .firstOrNull { it.resolve("keystore.properties").exists() }
val keyProps = Properties().apply {
    keyDir?.resolve("keystore.properties")?.inputStream()?.use { load(it) }
}

android {
    namespace = "fr.herboristitie.app"
    compileSdk = 35

    defaultConfig {
        applicationId = "fr.herboristitie.app"
        minSdk = 26
        targetSdk = 35
        versionCode = 5
        versionName = "1.5.0"
    }

    signingConfigs {
        if (keyProps.isNotEmpty()) {
            create("release") {
                storeFile = keyDir!!.resolve(keyProps.getProperty("storeFile"))
                storePassword = keyProps.getProperty("storePassword")
                keyAlias = keyProps.getProperty("keyAlias")
                keyPassword = keyProps.getProperty("keyPassword")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = if (keyProps.isNotEmpty()) signingConfigs.getByName("release")
                            else signingConfigs.getByName("debug")
        }
    }

    // dossier produit par copyWeb : Gradle sait ainsi qu'il faut copier avant d'assembler
    sourceSets["main"].assets.srcDir(copyWeb.map { it.destinationDir.parentFile })

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

tasks.matching { it.name == "preBuild" }.configureEach { dependsOn(copyWeb) }

// Nom de fichier lisible : Herboristitie-1.0.0.apk
android.applicationVariants.all {
    outputs.all {
        (this as com.android.build.gradle.internal.api.BaseVariantOutputImpl).outputFileName =
            "Herboristitie-${versionName}.apk"
    }
}
