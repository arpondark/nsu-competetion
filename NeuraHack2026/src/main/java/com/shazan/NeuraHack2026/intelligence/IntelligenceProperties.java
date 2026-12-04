package com.shazan.NeuraHack2026.intelligence;

import lombok.Data;

/**
 * Every threshold and weight used by the intelligence engine, in one place so they can be
 * tuned from configuration (prefix {@code neurahack.intelligence}) without code changes.
 * Defaults follow the implementation spec. Values marked NOT VERIFIED in the spec are
 * starting points to tune during validation.
 */
@Data
public class IntelligenceProperties {

    private String policyVersion = "fusion-v1";
    private History history = new History();
    private Temporal temporal = new Temporal();
    private Hydraulic hydraulic = new Hydraulic();
    private Impact impact = new Impact();
    private Urgency urgency = new Urgency();
    private Reports reports = new Reports();
    private Fusion fusion = new Fusion();
    private Ranking ranking = new Ranking();

    @Data
    public static class History {
        private long seed = 42L;
        private int days = 28;
        private double consumptionNoise = 0.015;
        private double lossNoise = 0.05;
        private double nightFlowNoise = 0.02;
        private double weekendFactor = 0.97;
    }

    @Data
    public static class Temporal {
        private int baselineRows = 28;
        private int minBaselineRows = 7;
        private double zThreshold = 3.0;
        private double nightFlowChangePct = 10.0;
        private double madScale = 1.4826;
        private double relativeScaleFloor = 0.02;
        private double absoluteScaleFloor = 0.5;
        private double surgeConsumptionPct = 5.0;
        private double surgeInflowRatio = 0.8;
        private double billingConsumptionRatio = 1.1;
        private double strengthPerZ = 12.0;
        private double volumeDivisor = 1.5;
        private double nightFlowOnlyFactor = 0.8;
        private double unusualBase = 20.0;
        private double unusualPerZ = 5.0;
        private double unusualCap = 50.0;
        private double surgeScore = 20.0;
        private double normalPerZ = 5.0;
        private double normalCap = 15.0;
    }

    @Data
    public static class Hydraulic {
        private double high = 85;
        private double medium = 60;
        private double low = 30;
        private double noEvent = 10;
        private double longOpenHours = 3;
        private double longOpenBonus = 10;
        private double halfLifeHours = 24;
        private double recentEndedHours = 48;
        private double staleReliability = 0.6;
    }

    @Data
    public static class Impact {
        private double hospital = 35;
        private double clinic = 30;
        private double school = 20;
        private double other = 0;
        private double siteCap = 60;
        private double populationWeight = 40;
    }

    @Data
    public static class Urgency {
        private double sla24 = 100;
        private double sla48 = 75;
        private double sla72 = 50;
        private double slaLater = 25;
        private double maxAgeBonus = 20;
    }

    @Data
    public static class Reports {
        private int dedupWindowMinutes = 60;
        private double similarityThreshold = 0.6;
        private double recentHours = 6;
        private double olderHours = 72;
        private double recentThemeWeight = 25;
        private double olderThemeWeight = 10;
        private double socialChannelWeight = 0.5;
        private double otherChannelWeight = 1.0;
        private double memberBonus = 0.1;
        private double themeWeightCap = 1.5;
        private int viralMinMembers = 5;
        private double viralSocialShare = 0.6;
        private double geoRadiusKm = 1.5;
    }

    @Data
    public static class Fusion {
        private double hydraulicHigh = 60;
        private double hydraulicMedium = 30;
        private double complaintHigh = 50;
        private double complaintMedium = 25;
        private double confidenceCap = 0.95;
        private double reviewBelow = 0.6;
        private double feedStale = 0.7;
        private double feedOffline = 0.5;
        private double noSensor = 0.8;
        private double flaggedMetrics = 0.7;
    }

    @Data
    public static class Ranking {
        private double anomalyWeight = 0.30;
        private double hydraulicWeight = 0.25;
        private double impactWeight = 0.20;
        private double complaintWeight = 0.15;
        private double urgencyWeight = 0.10;
    }
}
