# Multi-stage build: compile with Maven on JDK 21, run on a small JRE image.
FROM maven:3.9-eclipse-temurin-21 AS build
WORKDIR /src/NeuraHack2026
COPY NeuraHack2026/pom.xml .
RUN mvn -q -B dependency:go-offline
COPY NeuraHack2026/src ./src
COPY ai/history/generated_history.json ../ai/history/generated_history.json
RUN mvn -q -B -DskipTests package

FROM eclipse-temurin:21-jre-alpine
WORKDIR /app
COPY --from=build /src/NeuraHack2026/target/*.jar app.jar
EXPOSE 8080
# The Data_Pack is mounted read-only at /data (see compose.yaml); it is never copied into the image.
ENTRYPOINT ["java", "-jar", "/app/app.jar"]
