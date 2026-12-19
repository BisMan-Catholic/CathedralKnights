# kotlinx.serialization: keep the generated serializers of the app's and core's models.
-keepattributes *Annotation*, InnerClasses
-dontnote kotlinx.serialization.**
-keepclassmembers class com.bismancatholic.cathedralknights.** {
    *** Companion;
}
-keepclasseswithmembers class com.bismancatholic.cathedralknights.** {
    kotlinx.serialization.KSerializer serializer(...);
}
-keep,includedescriptorclasses class com.bismancatholic.cathedralknights.**$$serializer { *; }
