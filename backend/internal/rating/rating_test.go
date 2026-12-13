package rating

import "testing"

func TestTier(t *testing.T) {
	tests := []struct {
		name   string
		rating int
		want   string
	}{
		{"bottom of D", 0, "D"},
		{"top of D", 300, "D"},
		{"bottom of C", 301, "C"},
		{"top of C", 600, "C"},
		{"bottom of B", 601, "B"},
		{"top of B", 900, "B"},
		{"bottom of A", 901, "A"},
		{"top of A", 1200, "A"},
		{"bottom of S", 1201, "S"},
		{"top of S", 1500, "S"},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := Tier(tt.rating); got != tt.want {
				t.Errorf("Tier(%d) = %q, want %q", tt.rating, got, tt.want)
			}
		})
	}
}

func TestDelta(t *testing.T) {
	tests := []struct {
		name          string
		winner, loser int
		want          int
	}{
		{"even match pays the floor", 150, 150, 25},
		{"low tier upsets high tier", 150, 1350, 50},
		{"favorite beats lower tier", 1350, 150, 25},
		{"C 300 upsets S 1201", 300, 1201, 50},
		{"B 750 beats A 1050", 750, 1050, 42},
		{"A 1050 beats B 750", 1050, 750, 25},
		{"gap of 100", 600, 700, 32},
		{"gap of 200", 600, 800, 38},
		{"gap of 300", 600, 900, 42},
		{"gap of 400", 500, 900, 45},
		{"gap of 600", 500, 1100, 48},
		{"gap of 900", 100, 1000, 50},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := Delta(tt.winner, tt.loser); got != tt.want {
				t.Errorf("Delta(%d, %d) = %d, want %d", tt.winner, tt.loser, got, tt.want)
			}
		})
	}
}

func TestApply(t *testing.T) {
	tests := []struct {
		name   string
		rating int
		delta  int
		want   int
	}{
		{"within bounds", 800, 35, 835},
		{"within bounds, losing", 800, -42, 758},
		{"clamped at the top", 1490, 50, 1500},
		{"clamped at the bottom", 10, -25, 0},
		{"already at the top", 1500, 25, 1500},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := Apply(tt.rating, tt.delta); got != tt.want {
				t.Errorf("Apply(%d, %d) = %d, want %d", tt.rating, tt.delta, got, tt.want)
			}
		})
	}
}
